"""Standard Webhooks verification (standardwebhooks.com).

HMAC-SHA256 over "id.timestamp.body" with the endpoint's whsec_ secret,
compared in constant time against every v1 signature in the header. Tested
against the standard's published vector. Any Standard Webhooks library
verifies our deliveries as well.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import time
from collections.abc import Mapping, Sequence
from typing import Any

from .errors import PaperfulWebhookError

_SECRET_PREFIX = "whsec_"


def _read_header(headers: Mapping[str, str], name: str) -> str | None:
    for key, value in headers.items():
        if key.lower() == name:
            return value
    return None


def _to_bytes(payload: str | bytes) -> bytes:
    return payload.encode("utf-8") if isinstance(payload, str) else payload


def _sign(secret: str, content: bytes) -> str:
    if not secret.startswith(_SECRET_PREFIX):
        raise PaperfulWebhookError("secret_invalid")
    try:
        key = base64.b64decode(secret[len(_SECRET_PREFIX) :], validate=True)
    except (binascii.Error, ValueError) as error:
        raise PaperfulWebhookError("secret_invalid") from error
    return base64.b64encode(hmac.new(key, content, hashlib.sha256).digest()).decode("ascii")


def _content(message_id: str, timestamp: str, body: bytes) -> bytes:
    return f"{message_id}.{timestamp}.".encode() + body


def sign_webhook(secret: str, message_id: str, timestamp: int, body: str | bytes) -> str:
    """The "v1,<signature>" header value for a message."""
    return "v1," + _sign(secret, _content(message_id, str(timestamp), _to_bytes(body)))


def create_webhook_headers(secret: str, message_id: str, timestamp: int, body: str | bytes) -> dict[str, str]:
    """The three headers a delivery carries, for a test of your handler."""
    return {
        "webhook-id": message_id,
        "webhook-timestamp": str(timestamp),
        "webhook-signature": sign_webhook(secret, message_id, timestamp, body),
    }


def verify_webhook(
    payload: str | bytes,
    headers: Mapping[str, str],
    secret: str | Sequence[str],
    *,
    tolerance_seconds: int = 300,
    now: float | None = None,
) -> Any:
    """Check the signature and the timestamp, then return the parsed body.

    payload must be the raw body exactly as received. secret may be a list
    while a secret is being rotated.
    """
    message_id = _read_header(headers, "webhook-id")
    timestamp = _read_header(headers, "webhook-timestamp")
    signatures = _read_header(headers, "webhook-signature")
    if message_id is None or timestamp is None or signatures is None:
        raise PaperfulWebhookError("missing_headers")
    if not (timestamp.isascii() and timestamp.isdigit() and len(timestamp) <= 12):
        raise PaperfulWebhookError("timestamp_invalid")
    current = time.time() if now is None else now
    if abs(current - int(timestamp)) > tolerance_seconds:
        raise PaperfulWebhookError("timestamp_outside_tolerance")

    secrets = [secret] if isinstance(secret, str) else list(secret)
    if not secrets:
        raise PaperfulWebhookError("secret_invalid")
    body = _to_bytes(payload)
    content = _content(message_id, timestamp, body)
    received = [entry[3:] for entry in signatures.split(" ") if entry.startswith("v1,")]
    matched = False
    for candidate_secret in secrets:
        expected = _sign(candidate_secret, content)
        for candidate in received:
            matched = hmac.compare_digest(candidate.encode(), expected.encode()) or matched
    if not matched:
        raise PaperfulWebhookError("no_matching_signature")
    try:
        return json.loads(body)
    except ValueError as error:
        raise PaperfulWebhookError("body_invalid") from error
