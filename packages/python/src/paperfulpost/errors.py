"""Errors the SDK raises. PaperfulError carries the API's own error body."""

from __future__ import annotations


class PaperfulError(Exception):
    """The API refused a call. Fields mirror the error body (api.md, Errors)."""

    def __init__(
        self,
        *,
        status: int,
        type: str,
        code: str,
        message: str,
        param: str | None = None,
        doc_url: str | None = None,
        request_id: str | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.type = type
        self.code = code
        self.message = message
        self.param = param
        self.doc_url = doc_url
        self.request_id = request_id


class PaperfulConnectionError(Exception):
    """No response arrived (network failure or timeout) after every retry."""


WEBHOOK_FAILURES = (
    "missing_headers",
    "timestamp_invalid",
    "timestamp_outside_tolerance",
    "secret_invalid",
    "no_matching_signature",
    "body_invalid",
)


class PaperfulWebhookError(Exception):
    """A webhook delivery could not be verified. reason is one of WEBHOOK_FAILURES."""

    def __init__(self, reason: str) -> None:
        super().__init__(f"Webhook not verified: {reason}.")
        self.reason = reason
