"""The client over httpx's mock transport: what a caller relies on without
reading the code. The real API is exercised by the TypeScript end-to-end
test in the repository's src/devtools folder."""

import json

import httpx
import pytest

from paperfulpost import Paperful, PaperfulConnectionError, PaperfulError

EVENT_ERROR = {"error": {"type": "api_error", "code": "internal_error", "message": "try again", "param": None, "doc_url": "https://docs.example.test/e", "request_id": "req_1"}}
REQUEST = {
    "id": "sr_1", "object": "signature_request", "livemode": False, "created": "2027-01-15T00:00:00Z", "updated": "2027-01-15T00:00:00Z",
    "status": "awaiting_signer", "status_detail": None, "file": "file_1", "signer": {"name_hmac": None, "address_hmac": None},
    "options": {"branding": "standard", "delivery": "link", "attestation": False, "original": "destroy", "hold_days": None, "scan_retention_days": 365, "keep_envelope_image": False},
    "signature_fields": [], "tracking": {"outbound": None}, "price": {"currency": "usd", "total": 200, "lines": []}, "result": None,
    "webhook_endpoint": None, "expires_at": "2027-03-15T00:00:00Z", "data_deleted": False, "signer_url": None, "pdf_url": None, "metadata": {"ref": "a"},
}


def make_client(answers, seen, waits=None, **options):
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    return Paperful(
        "pfp_test_example",
        base_url="https://api.example.test",
        http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        sleep=(waits.append if waits is not None else (lambda _seconds: None)),
        **options,
    )


def test_idempotency_key_survives_a_retry_and_the_response_is_a_model():
    seen, waits = [], []
    client = make_client([httpx.Response(500, json=EVENT_ERROR), httpx.Response(503, json=EVENT_ERROR), httpx.Response(201, json=REQUEST)], seen, waits)
    created = client.signature_requests.create(file="file_1", signer={"name": "Example Signer"})
    assert created.id == "sr_1" and created.status.value == "awaiting_signer"
    assert len(seen) == 3 and len(waits) == 2
    assert {request.headers["idempotency-key"] for request in seen} != set()
    assert len({request.headers["idempotency-key"] for request in seen}) == 1
    assert seen[0].headers["authorization"] == "Bearer pfp_test_example"
    assert seen[0].headers["paperful-version"] == "2027-01-15"


def test_a_retry_after_that_is_not_a_finite_number_falls_back_to_backoff():
    seen, waits = [], []
    busy = [httpx.Response(429, json=EVENT_ERROR, headers={"retry-after": value}) for value in ("nan", "inf")]
    client = make_client([*busy, httpx.Response(201, json=REQUEST)], seen, waits)
    client.signature_requests.create(file="file_1")
    assert "signer" not in json.loads(seen[0].content)
    assert len(waits) == 2 and all(0 < wait <= 8 for wait in waits)


def test_a_refusal_is_not_retried_and_maps_the_error():
    seen = []
    client = make_client([httpx.Response(400, json={"error": {"type": "invalid_request_error", "code": "address_undeliverable", "message": "Check line1.", "param": "signer.address.line1", "doc_url": "d", "request_id": "req_9"}})], seen)
    with pytest.raises(PaperfulError) as caught:
        client.signature_requests.retrieve("sr_1")
    assert (caught.value.status, caught.value.code, caught.value.param, caught.value.request_id) == (400, "address_undeliverable", "signer.address.line1", "req_9")
    assert len(seen) == 1


# Breaks when an ID can change the route: "." and ".." collapsed by URL
# parsing (an update would become a create), or "/", "?", "#", "%" and
# whitespace read as syntax. Refused before any request; any other ID is one
# percent-encoded segment.
def test_an_id_cannot_change_the_route():
    seen = []
    client = make_client([httpx.Response(200, json=REQUEST)], seen)
    for bad in ["", ".", "..", "sr_1/cancel", "sr_1?x=1", "sr_1#x", "%2E%2E", "sr 1", "sr_1\n"]:
        with pytest.raises(ValueError, match="^An ID is not empty"):
            client.webhook_endpoints.update(bad, url="https://example.test/h")
        with pytest.raises(ValueError, match="^An ID is not empty"):
            client.signature_requests.retrieve(bad)
    assert seen == []
    # A server's URL parser reads a backslash as a slash; encoded, it stays in the ID.
    client.signature_requests.retrieve("sr_1\\cancel")
    assert seen[0].url.raw_path == b"/v1/signature_requests/sr_1%5Ccancel"


def test_an_upload_streams_as_multipart_and_is_retried_only_when_it_can_be_reopened(tmp_path):
    pdf = tmp_path / "agreement.pdf"
    pdf.write_bytes(b"%PDF-1.4 synthetic")
    seen = []
    client = make_client([httpx.Response(502, json=EVENT_ERROR), httpx.Response(201, json=REQUEST)], seen)
    client.signature_requests.create(file=pdf, signer={"name": "Example Signer"}, metadata={"ref": "a"}, attestation=True)
    assert len(seen) == 2
    assert seen[1].headers["content-type"].startswith("multipart/form-data; boundary=")
    body = seen[1].read().decode("latin-1")
    assert 'name="signer[name]"\r\n\r\nExample Signer' in body and 'name="attestation"\r\n\r\ntrue' in body
    assert body.index('name="signer[name]"') < body.index('name="file"') and "%PDF-1.4 synthetic" in body

    one_shot = iter([b"%PDF-1.4"])
    seen = []
    client = make_client([httpx.ConnectError("reset")], seen)
    with pytest.raises(PaperfulConnectionError):
        client.signature_requests.create(file=one_shot, signer={"name": "Example Signer"})
    assert len(seen) == 1


def test_a_large_upload_is_read_in_chunks(tmp_path):
    produced = []

    def chunks():
        for _ in range(100):
            produced.append(1)
            yield b"x" * (1024 * 1024)

    from paperfulpost._multipart import UploadSource, create_multipart_body

    body, _content_type = create_multipart_body([("a", "b")], UploadSource("big.pdf", chunks, False))
    widest = consumed = 0
    for part in body:
        if len(part) == 1024 * 1024:
            consumed += 1
        widest = max(widest, len(produced) - consumed)
    assert consumed == 100 and widest <= 1


def test_pagination_walks_every_page_and_filters_use_brackets():
    page1 = {"object": "list", "data": [{**REQUEST, "id": "sr_3"}, {**REQUEST, "id": "sr_2"}], "has_more": True}
    page2 = {"object": "list", "data": [{**REQUEST, "id": "sr_1"}], "has_more": False}
    seen = []
    client = make_client([httpx.Response(200, json=page1), httpx.Response(200, json=page2)], seen)
    ids = [item.id for item in client.signature_requests.list(status="completed", created={"gte": "2027-01-01"}, limit=2)]
    assert ids == ["sr_3", "sr_2", "sr_1"]
    assert seen[0].url.params["created[gte]"] == "2027-01-01" and seen[0].url.params["status"] == "completed"
    assert seen[1].url.params["starting_after"] == "sr_2"
    assert all(request.method == "GET" and "idempotency-key" not in request.headers for request in seen)


def test_a_str_file_is_always_sent_as_json_never_read_as_a_path(tmp_path):
    secret = tmp_path / "dot-env"
    secret.write_text("SECRET=do-not-upload")
    for given in [str(secret), "http://example.test/doc.pdf", "file_1", "https://example.test/doc.pdf"]:
        seen = []
        client = make_client([httpx.Response(201, json=REQUEST)], seen)
        client.signature_requests.create(file=given, signer={"name": "Example Signer"})
        assert seen[0].headers["content-type"] == "application/json"
        body = seen[0].read().decode()
        assert '"file":' in body and "do-not-upload" not in body
