"""One request path for every call: bearer auth, the dated version header,
an Idempotency-Key set on every create and reused across retries, retries
with backoff for network failures, 408, 429, 5xx and a key still in use,
and the API's error body as a PaperfulError. A streamed upload that cannot
be reopened is sent once."""

from __future__ import annotations

import math
import random
import time
import uuid
from collections.abc import Callable
from typing import Any

import httpx

from ._multipart import UploadSource, create_multipart_body, flatten_fields
from .errors import PaperfulConnectionError, PaperfulError

API_VERSION = "2027-01-15"
DEFAULT_BASE_URL = "https://api.paperfulpost.com"
_RETRY_STATUSES = {408, 429, 500, 502, 503, 504}


def _backoff_seconds(attempt: int, retry_after: str | None) -> float:
    if retry_after is not None:
        try:
            seconds = float(retry_after)
        except ValueError:
            seconds = math.nan
        # float() also accepts "nan" and "inf", which sleep() refuses.
        if math.isfinite(seconds):
            return min(max(seconds, 0.0), 30.0)
    return min(0.5 * 2**attempt, 8.0) * (0.75 + random.random() * 0.5)


def _error_from(response: httpx.Response) -> PaperfulError:
    request_id = response.headers.get("request-id")
    try:
        error = response.json().get("error") or {}
    except ValueError:
        return PaperfulError(
            status=response.status_code,
            type="api_error",
            code="unparseable_response",
            message=f"HTTP {response.status_code} with a body that is not JSON.",
            request_id=request_id,
        )
    return PaperfulError(
        status=response.status_code,
        type=error.get("type", "api_error"),
        code=error.get("code", "unknown_error"),
        message=error.get("message", f"HTTP {response.status_code}"),
        param=error.get("param"),
        doc_url=error.get("doc_url"),
        request_id=error.get("request_id", request_id),
    )


class Transport:
    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
        api_version: str = API_VERSION,
        max_retries: int = 2,
        timeout: float = 60.0,
        upload_timeout: float = 600.0,
        http_client: httpx.Client | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._api_version = api_version
        self._max_retries = max_retries
        self._timeout = timeout
        self._upload_timeout = upload_timeout
        self._client = http_client or httpx.Client()
        self._sleep = sleep

    def request(
        self,
        method: str,
        path: str,
        *,
        query: dict[str, Any] | None = None,
        json: Any = None,
        upload: tuple[dict[str, Any], UploadSource] | None = None,
        idempotency_key: str | None = None,
    ) -> Any:
        key = None if method == "GET" else (idempotency_key or str(uuid.uuid4()))
        params = flatten_fields(query) if query else None
        for attempt in range(self._max_retries + 1):
            can_retry = attempt < self._max_retries and (upload is None or upload[1].replayable)
            headers = {
                "authorization": f"Bearer {self._api_key}",
                "paperful-version": self._api_version,
                "accept": "application/json",
            }
            if key is not None:
                headers["idempotency-key"] = key
            kwargs: dict[str, Any] = {"headers": headers, "params": params, "timeout": self._timeout}
            if upload is not None:
                body, content_type = create_multipart_body(flatten_fields(upload[0]), upload[1])
                headers["content-type"] = content_type
                kwargs.update(content=body, timeout=self._upload_timeout)
            elif json is not None:
                kwargs["json"] = json
            try:
                response = self._client.request(method, f"{self._base_url}{path}", **kwargs)
            except httpx.TransportError as error:
                if not can_retry:
                    raise PaperfulConnectionError("No response from the API.") from error
                self._sleep(_backoff_seconds(attempt, None))
                continue
            if response.is_success:
                return response.json()
            failure = _error_from(response)
            retryable = response.status_code in _RETRY_STATUSES or failure.code == "idempotency_key_in_use"
            if not (can_retry and retryable):
                raise failure
            self._sleep(_backoff_seconds(attempt, response.headers.get("retry-after")))
        raise PaperfulConnectionError("unreachable")  # pragma: no cover
