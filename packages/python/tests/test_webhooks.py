"""Standard Webhooks verification against the standard's published vector
(the same secret, id, timestamp and body every library's tests use)."""

import pytest

from paperfulpost import PaperfulWebhookError, create_webhook_headers, sign_webhook, verify_webhook

SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"
MESSAGE_ID = "msg_p5jXN8AQM9LWM0D4loKWxJek"
TIMESTAMP = 1614265330
BODY = '{"test": 2432232314}'
SIGNATURE = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE="
HEADERS = {"webhook-id": MESSAGE_ID, "webhook-timestamp": str(TIMESTAMP), "webhook-signature": SIGNATURE}
NOW = TIMESTAMP + 10


def reason_of(**overrides):
    arguments = {"payload": BODY, "headers": HEADERS, "secret": SECRET, "now": NOW, **overrides}
    with pytest.raises(PaperfulWebhookError) as caught:
        verify_webhook(arguments.pop("payload"), arguments.pop("headers"), arguments.pop("secret"), **arguments)
    return caught.value.reason


def test_signs_the_standard_vector_and_verifies_it():
    assert sign_webhook(SECRET, MESSAGE_ID, TIMESTAMP, BODY) == SIGNATURE
    assert verify_webhook(BODY, HEADERS, SECRET, now=NOW) == {"test": 2432232314}
    assert verify_webhook(BODY.encode(), HEADERS, SECRET, now=NOW) == {"test": 2432232314}


def test_one_changed_byte_is_refused():
    assert reason_of(payload='{"test": 2432232315}') == "no_matching_signature"
    assert reason_of(headers={**HEADERS, "webhook-signature": SIGNATURE.replace("g0hM", "g0hN")}) == "no_matching_signature"
    assert reason_of(headers={**HEADERS, "webhook-id": "msg_other"}) == "no_matching_signature"


def test_a_list_of_signatures_and_a_rotated_secret():
    verify_webhook(BODY, {**HEADERS, "webhook-signature": f"v1,AAAA {SIGNATURE} v2,ignored"}, SECRET, now=NOW)
    verify_webhook(BODY, HEADERS, ["whsec_bm90LXRoZS1jdXJyZW50LXNlY3JldA==", SECRET], now=NOW)
    assert reason_of(secret=[]) == "secret_invalid"


def test_timestamp_headers_and_secret_are_checked():
    assert reason_of(now=TIMESTAMP + 301) == "timestamp_outside_tolerance"
    assert reason_of(now=TIMESTAMP - 301) == "timestamp_outside_tolerance"
    verify_webhook(BODY, HEADERS, SECRET, now=TIMESTAMP + 301, tolerance_seconds=600)
    assert reason_of(headers={**HEADERS, "webhook-timestamp": "soon"}) == "timestamp_invalid"
    assert reason_of(headers={"webhook-id": MESSAGE_ID}) == "missing_headers"
    assert reason_of(secret="not-a-secret") == "secret_invalid"


def test_created_headers_verify():
    headers = create_webhook_headers(SECRET, "msg_test", 1_700_000_000, '{"id":"evt_1"}')
    assert verify_webhook('{"id":"evt_1"}', headers, SECRET, now=1_700_000_000) == {"id": "evt_1"}
