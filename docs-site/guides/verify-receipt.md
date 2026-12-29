# Verify a receipt

Accounts with traceability get a signed receipt for each signature request once it is final, in `result.receipt` and in [the custody timeline](/reference/signature-requests). You can check it offline, years later, without calling us.

A receipt states only what our staff observed: that paper bearing this request's page codes came back by mail, which checks were made on it and by which staff role, the attester's finding when attestation was ordered, and whether one person did more than one of receiving, verifying and attesting. It never says a signature was made by hand by a particular person.

## What you get

A receipt is a compact JWS (RFC 7515): three base64url parts joined by dots, `header.payload.signature`.

| Part | Content |
| --- | --- |
| Header | `{"alg":"EdDSA","kid":"live_...","typ":"pfp-receipt+jws"}` |
| Payload | The receipt as JSON (below) |
| Signature | Ed25519 over `header.payload` (RFC 8037) |

The payload:

| Field | Meaning |
| --- | --- |
| `object` | `receipt` |
| `request` | The signature request ID (`sr_...`) |
| `livemode` | `false` for a test receipt. Check it. |
| `outcome` | `signed`, `refused` or `rejected` |
| `issued` | When we signed it |
| `one_person_several_roles` | `true` when one staff member did more than one of receiving, verifying and attesting |
| `scans` | Each scan file ID with its SHA-256, so you can check a scan you downloaded |
| `events` | Every custody entry, oldest first, with its hash |
| `final_seq`, `final_hash` | The last entry the receipt covers, and its hash |

Entries added after the receipt (the original shredded or returned, data deleted) come as signed **addenda** in `receipt_addenda`, oldest first. An addendum has `object: "receipt_addendum"`, `typ` `pfp-receipt-addendum+jws`, its number in `addendum`, the receipt's `receipt_final_hash`, the hash it `continues_from`, its own `events` and `final_hash`.

## Key sets

| Mode | Key set |
| --- | --- |
| Live | `https://api.paperfulpost.com/.well-known/paperfulpost-keys.json` |
| Test | `https://api.paperfulpost.com/.well-known/paperfulpost-test-keys.json` |

Each is `{"keys": [...]}`, a list of Ed25519 public keys as JWKs (`kty` `OKP`, `crv` `Ed25519`, `x`, `kid`). A live key ID starts with `live_` and a test key ID with `test_`. A test key is never in the live set, so a test receipt never verifies as live. Old keys stay listed after a rotation. Save the key set beside the receipts you archive.

## Steps

1. Split the receipt at the dots and decode the header. Refuse it unless `alg` is `EdDSA` and `typ` is `pfp-receipt+jws` (or `pfp-receipt-addendum+jws` for an addendum).
2. Find the key whose `kid` equals the header's `kid` in the key set of the mode you expect. For a live receipt use only the live set.
3. Verify the Ed25519 signature over the ASCII bytes of `header.payload`.
4. Decode the payload. Check `livemode`, `request` and `object`.
5. Recompute the chain. For each entry in `events`, in order: its `prev_hash` must equal the previous entry's `hash` (64 zeros for `seq` 1); remove `prev_hash` and `hash`, serialize the rest as RFC 8785 canonical JSON (keys sorted, no spaces), and check that SHA-256 of `prev_hash` followed by that JSON, as lowercase hex, equals `hash`. The last `hash` must equal `final_hash`.
6. For each addendum, check steps 1 to 5 with its own `continues_from` in place of 64 zeros, and check that its `receipt_final_hash` equals the receipt's `final_hash` and that addendum 1 continues from it.

A changed byte anywhere fails step 3. An entry removed or altered fails step 5.

## TypeScript

Node 20 or later, or any runtime with WebCrypto Ed25519. No packages needed.

```ts
const decoder = new TextDecoder();
const encoder = new TextEncoder();

function fromBase64URL(text: string): Uint8Array {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function verifyReceipt(jws: string, keySet: { keys: { kid: string; x: string }[] }, start = '0'.repeat(64)) {
  const [header, payload, signature] = jws.split('.');
  const { alg, kid } = JSON.parse(decoder.decode(fromBase64URL(header)));
  const jwk = keySet.keys.find((key) => key.kid === kid);
  if (alg !== 'EdDSA' || !jwk) throw new Error('unknown key');
  const key = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: jwk.x }, 'Ed25519', false, ['verify']);
  const valid = await crypto.subtle.verify('Ed25519', key, fromBase64URL(signature), encoder.encode(`${header}.${payload}`));
  if (!valid) throw new Error('bad signature');
  const body = JSON.parse(decoder.decode(fromBase64URL(payload)));
  let previous = body.continues_from ?? start;
  for (const { prev_hash, hash, ...entry } of body.events) {
    if (prev_hash !== previous || (await sha256Hex(prev_hash + canonical(entry))) !== hash) throw new Error(`chain broken at ${entry.seq}`);
    previous = hash;
  }
  if (previous !== body.final_hash) throw new Error('final hash differs');
  return body; // check body.livemode and body.request yourself
}
```

## Python

With the `cryptography` package.

```python
import base64, hashlib, json
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

def b64url(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))

def canonical(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)

def verify_receipt(jws: str, key_set: dict, start: str = "0" * 64) -> dict:
    header, payload, signature = jws.split(".")
    head = json.loads(b64url(header))
    jwk = next(key for key in key_set["keys"] if key["kid"] == head["kid"])
    assert head["alg"] == "EdDSA"
    Ed25519PublicKey.from_public_bytes(b64url(jwk["x"])).verify(b64url(signature), f"{header}.{payload}".encode())
    body = json.loads(b64url(payload))
    previous = body.get("continues_from", start)
    for entry in body["events"]:
        entry = dict(entry)
        prev_hash, digest = entry.pop("prev_hash"), entry.pop("hash")
        assert prev_hash == previous
        assert hashlib.sha256((prev_hash + canonical(entry)).encode()).hexdigest() == digest
        previous = digest
    assert previous == body["final_hash"]
    return body  # check body["livemode"] and body["request"] yourself
```

## Test mode

In test mode, `POST /v1/test_helpers/signature_requests/{id}/advance` to `completed` on an account with traceability returns a real receipt signed with the test key, with `livemode: false`. It verifies against the test key set only. Build and test your verification against it before you go live.
