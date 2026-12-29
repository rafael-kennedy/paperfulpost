"""The paperfulpost client: Paperful(api_key). A thin layer over the
generated package (paperfulpost._generated, from openapi.json): resource methods
named as api.md names them, auto-pagination, automatic idempotency keys,
streamed uploads, webhook verification and test helpers. Responses are the
generated model classes."""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from typing import Any
from urllib.parse import quote

import httpx

from ._generated.models.balance import Balance
from ._generated.models.custody_timeline import CustodyTimeline
from ._generated.models.event import Event
from ._generated.models.file import File
from ._generated.models.quote import Quote
from ._generated.models.request_log import RequestLog
from ._generated.models.signature_request import SignatureRequest
from ._generated.models.webhook_endpoint import WebhookEndpoint
from ._multipart import to_upload_source
from ._transport import API_VERSION, DEFAULT_BASE_URL, Transport
from .pagination import PagedList
from .webhooks import verify_webhook


_REFUSED_IN_ID = re.compile(r"[/?#%\s]")


def _id(value: str) -> str:
    """An ID as one path segment, the rule the TypeScript and Rust SDKs share.
    Empty, "." and ".." are refused because URL parsing drops or collapses
    them (an update would become a create), and "/", "?", "#", "%" and
    whitespace because they would be read as path, query, fragment or an
    escape. Anything else is percent-encoded. Raised before any request."""
    if value in ("", ".", "..") or _REFUSED_IN_ID.search(value):
        raise ValueError("An ID is not empty, . or .., and has no /, ?, #, % or whitespace.")
    return quote(value, safe="")


class _Resource:
    def __init__(self, transport: Transport) -> None:
        self._transport = transport

    def _paged(self, path: str, parse: Callable[[dict[str, Any]], Any], params: dict[str, Any]) -> PagedList[Any]:
        def fetch(cursor: str | None) -> dict[str, Any]:
            query = {**params, **({"starting_after": cursor} if cursor else {})}
            return self._transport.request("GET", path, query=query)

        return PagedList(fetch, parse, params.get("starting_after"))

    def _create(self, path: str, body: dict[str, Any], idempotency_key: str | None) -> Any:
        """JSON, or streamed multipart when file is the PDF itself."""
        file = body.get("file")
        fields = {key: value for key, value in body.items() if key != "file" and value is not None}
        # Every str is a file_ ID or a URL and goes to the API as JSON,
        # never a local path: a path is a pathlib.Path (os.PathLike) or an
        # open file, so untrusted text cannot name a file on this machine.
        if file is None or isinstance(file, str):
            payload = fields if file is None else {**fields, "file": file}
            return self._transport.request("POST", path, json=payload, idempotency_key=idempotency_key)
        return self._transport.request("POST", path, upload=(fields, to_upload_source(file)), idempotency_key=idempotency_key)


def _signer(signer: Mapping[str, Any] | None) -> dict[str, Any]:
    return {} if signer is None else {"signer": dict(signer)}


class SignatureRequests(_Resource):
    def create(
        self,
        *,
        file: Any = None,
        signer: Mapping[str, Any] | None = None,
        idempotency_key: str | None = None,
        **options: Any,
    ) -> SignatureRequest:
        """file: a file_ ID or an https URL (a str, sent as is), or the PDF
        itself (bytes, a pathlib.Path, an open binary file), streamed to the
        API. A str is never read as a local path. signer: its name and
        address are needed only for mail delivery. options: delivery,
        branding, attestation, original, expires_in_days, signature_fields,
        webhook_endpoint, metadata, and the other create fields."""
        body = self._create("/v1/signature_requests", {"file": file, **_signer(signer), **options}, idempotency_key)
        return SignatureRequest.from_dict(body)

    def retrieve(self, request_id: str) -> SignatureRequest:
        return SignatureRequest.from_dict(self._transport.request("GET", f"/v1/signature_requests/{_id(request_id)}"))

    def list(self, **params: Any) -> PagedList[SignatureRequest]:
        """Filters: status, created={"gte": ...}, updated={"gte": ...}, metadata={...}."""
        return self._paged("/v1/signature_requests", SignatureRequest.from_dict, params)

    def cancel(self, request_id: str) -> SignatureRequest:
        return SignatureRequest.from_dict(self._transport.request("POST", f"/v1/signature_requests/{_id(request_id)}/cancel"))

    def issue_signer_link(self, request_id: str) -> SignatureRequest:
        """New signer_url and pdf_url; the old ones stop working."""
        return SignatureRequest.from_dict(self._transport.request("POST", f"/v1/signature_requests/{_id(request_id)}/signer_link"))

    def delete_data(self, request_id: str) -> SignatureRequest:
        return SignatureRequest.from_dict(self._transport.request("POST", f"/v1/signature_requests/{_id(request_id)}/delete_data"))

    def custody_timeline(self, request_id: str) -> CustodyTimeline:
        """Every custody entry; hashes, the receipt and its addenda for traceability accounts."""
        return CustodyTimeline.from_dict(self._transport.request("GET", f"/v1/signature_requests/{_id(request_id)}/custody_events"))

    def update_metadata(self, request_id: str, metadata: Mapping[str, Any]) -> SignatureRequest:
        body = self._transport.request("POST", f"/v1/signature_requests/{_id(request_id)}/metadata", json={"metadata": dict(metadata)})
        return SignatureRequest.from_dict(body)

    def extend_original(self, request_id: str, *, hold_days: int) -> SignatureRequest:
        body = self._transport.request("POST", f"/v1/signature_requests/{_id(request_id)}/extend_original", json={"hold_days": hold_days})
        return SignatureRequest.from_dict(body)

    def release_original(self, request_id: str, *, to: Mapping[str, Any]) -> SignatureRequest:
        """The release waits for confirmation with a fresh sign-in in the dashboard."""
        body = self._transport.request("POST", f"/v1/signature_requests/{_id(request_id)}/release_original", json={"to": dict(to)})
        return SignatureRequest.from_dict(body)


class Quotes(_Resource):
    def create(
        self, *, file: Any = None, page_count: int | None = None, signer: Mapping[str, Any] | None = None, **options: Any
    ) -> Quote:
        body = self._create("/v1/quotes", {"file": file, "page_count": page_count, **_signer(signer), **options}, None)
        return Quote.from_dict(body)


class Files(_Resource):
    def create(self, *, file: Any, metadata: Mapping[str, Any] | None = None, idempotency_key: str | None = None) -> File:
        body = self._create("/v1/files", {"file": file, "metadata": metadata}, idempotency_key)
        return File.from_dict(body)

    def retrieve(self, file_id: str) -> File:
        return File.from_dict(self._transport.request("GET", f"/v1/files/{_id(file_id)}"))


class WebhookEndpoints(_Resource):
    def create(self, *, url: str, idempotency_key: str | None = None, **options: Any) -> WebhookEndpoint:
        """The signing secret is in this response only; keep it."""
        body = self._transport.request("POST", "/v1/webhook_endpoints", json={"url": url, **options}, idempotency_key=idempotency_key)
        return WebhookEndpoint.from_dict(body)

    def retrieve(self, endpoint_id: str) -> WebhookEndpoint:
        return WebhookEndpoint.from_dict(self._transport.request("GET", f"/v1/webhook_endpoints/{_id(endpoint_id)}"))

    def list(self, **params: Any) -> PagedList[WebhookEndpoint]:
        return self._paged("/v1/webhook_endpoints", WebhookEndpoint.from_dict, params)

    def update(self, endpoint_id: str, **params: Any) -> WebhookEndpoint:
        return WebhookEndpoint.from_dict(self._transport.request("POST", f"/v1/webhook_endpoints/{_id(endpoint_id)}", json=params))

    def delete(self, endpoint_id: str) -> dict[str, Any]:
        return self._transport.request("DELETE", f"/v1/webhook_endpoints/{_id(endpoint_id)}")


class Events(_Resource):
    def list(self, **params: Any) -> PagedList[Event]:
        """Oldest first, for 30 days: poll with starting_after set to the last event seen."""
        return self._paged("/v1/events", Event.from_dict, params)

    def retrieve(self, event_id: str) -> Event:
        return Event.from_dict(self._transport.request("GET", f"/v1/events/{_id(event_id)}"))

    def resend(self, event_id: str) -> Event:
        return Event.from_dict(self._transport.request("POST", f"/v1/events/{_id(event_id)}/resend"))


class RequestLogs(_Resource):
    def list(self, **params: Any) -> PagedList[RequestLog]:
        return self._paged("/v1/request_logs", RequestLog.from_dict, params)


class _TestHelperRequests(_Resource):
    def advance(self, request_id: str, *, status: str, status_detail: str | None = None, outcome: str | None = None) -> SignatureRequest:
        body = {"status": status, "status_detail": status_detail, "outcome": outcome}
        payload = {key: value for key, value in body.items() if value is not None}
        return SignatureRequest.from_dict(
            self._transport.request("POST", f"/v1/test_helpers/signature_requests/{_id(request_id)}/advance", json=payload)
        )


class TestHelpers:
    """Test mode only: live keys get 404."""

    __test__ = False  # not a pytest class

    def __init__(self, transport: Transport) -> None:
        self.signature_requests = _TestHelperRequests(transport)


class Webhooks:
    def __init__(self, secret: str | Sequence[str] | None) -> None:
        self._secret = secret

    def verify(
        self,
        payload: str | bytes,
        headers: Mapping[str, str],
        *,
        secret: str | Sequence[str] | None = None,
        tolerance_seconds: int = 300,
        now: float | None = None,
    ) -> Any:
        """Raises PaperfulWebhookError unless the delivery is signed with the
        secret (webhook_secret, or secret here) and recent."""
        chosen = secret if secret is not None else self._secret
        return verify_webhook(payload, headers, chosen if chosen is not None else [], tolerance_seconds=tolerance_seconds, now=now)


class Paperful:
    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
        api_version: str = API_VERSION,
        max_retries: int = 2,
        timeout: float = 60.0,
        upload_timeout: float = 600.0,
        webhook_secret: str | Sequence[str] | None = None,
        http_client: httpx.Client | None = None,
        sleep: Callable[[float], None] | None = None,
    ) -> None:
        extra: dict[str, Any] = {} if sleep is None else {"sleep": sleep}
        transport = Transport(
            api_key,
            base_url=base_url,
            api_version=api_version,
            max_retries=max_retries,
            timeout=timeout,
            upload_timeout=upload_timeout,
            http_client=http_client,
            **extra,
        )
        self.signature_requests = SignatureRequests(transport)
        self.quotes = Quotes(transport)
        self.files = Files(transport)
        self.webhook_endpoints = WebhookEndpoints(transport)
        self.events = Events(transport)
        self.request_logs = RequestLogs(transport)
        self.test_helpers = TestHelpers(transport)
        self.webhooks = Webhooks(webhook_secret)
        self._transport = transport

    def retrieve_balance(self) -> Balance:
        return Balance.from_dict(self._transport.request("GET", "/v1/balance"))
