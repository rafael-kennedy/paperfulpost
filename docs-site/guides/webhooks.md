# Webhooks

Deliveries follow [Standard Webhooks](https://www.standardwebhooks.com): any library for it verifies them, and so do the SDKs here.

## Headers

| Header | Value |
| --- | --- |
| `webhook-id` | The event ID (`evt_...`), the same on every retry and resend. Use it to ignore duplicates. |
| `webhook-timestamp` | Seconds since the epoch. |
| `webhook-signature` | `v1,<base64>`: HMAC-SHA256 over `webhook-id.webhook-timestamp.body` with your endpoint's secret. A list of signatures is space separated. |

The secret is `whsec_` plus base64, shown once when the endpoint is created. A create replayed after a lost response returns `secret: null`: delete the endpoint and create it again.

## Verify

Verify the raw body, not re-serialized JSON, and reject timestamps more than 5 minutes off.

```ts
import { createPaperful } from 'paperfulpost';
const pf = createPaperful(process.env.PAPERFUL_KEY!, { webhookSecret: process.env.PAPERFUL_WEBHOOK_SECRET });

app.post('/webhooks/paperful', express.raw({ type: 'application/json' }), async (req, res) => {
  const event = await pf.webhooks.verify(req.body, req.headers); // throws PaperfulWebhookError
  if (event.type === 'signature_request.completed') { /* ... */ }
  res.sendStatus(200);
});
```

```python
event = pf.webhooks.verify(request.get_data(), request.headers)  # raises PaperfulWebhookError
```

`PaperfulWebhookError.reason` is one of `missing_headers`, `timestamp_invalid`, `timestamp_outside_tolerance`, `secret_invalid`, `no_matching_signature`, `body_invalid`. To rotate a secret, pass both while you switch (`secret: [old, new]`). To test your handler, `createWebhookHeaders(secret, { id, timestamp, body })` (`paperfulpost/webhooks`) makes headers it will accept.

## Payload styles

Each endpoint picks `rich` (default: the event with a snapshot of the request in `data.object`) or `doorbell` (`type`, `id`, `object_id`, `created` and `metadata` only; fetch the object if you need more). Neither carries plain-text personal data, and both carry `metadata`.

## Events

`signature_request.created`, `.updated`, `.requires_action`, `.completed`, `.canceled`, `.expired`, `.corrected`, `original.disposed`, `balance.low`, `account.suspended`. `signature_request.corrected` fires when staff correct a check entry that changes a signature field's `result` or the request's status; the snapshot holds the corrected values. Filter with `enabled_events` on the endpoint (`["*"]` for all).

## Delivery and retries

Respond with a 2xx within 10 seconds. Failures retry at 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours, then every 12 hours for up to 3 days (11 attempts), then the delivery is marked failed. Resend any event with `POST /v1/events/{id}/resend` or `paperfulpost events resend`. Events are kept 30 days and listable at `GET /v1/events`, so polling works without any endpoint.

## Polling

Events are kept 30 days and listed at `GET /v1/events` in log order, oldest first, so polling works without any endpoint. Keep the ID of the last event the list returned and pass it as `starting_after` on the next poll: every event after it in the log appears once, including one whose transaction committed after a newer event. To do that, the list holds back events until every write that could still land before them has finished, usually a few milliseconds, longer only while a slow write is still running. So a webhook can arrive a moment before its event is listed, and `created` can be slightly earlier than that of the event before it. Use a cursor the list gave you, not an ID from a webhook.

Endpoint URLs must be `https` on port 443 and are checked when created and again at each delivery.
