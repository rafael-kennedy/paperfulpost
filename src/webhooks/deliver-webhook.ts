// One attempt of one delivery. The attempt is claimed
// in the database first, so a duplicate or late queue message sends
// nothing; the body is built from the event's sealed snapshot, signed in
// the vault with the endpoint's secret (Standard Webhooks), and sent
// through the fetch guard (or, for a static IP endpoint, the relay),
// reading at most 256 KB of the answer and following no redirect. A 2xx
// answer succeeds. Otherwise the next attempt is queued with a delay, on
// the schedule 1 m, 5 m, 30 m, 2 h, 6 h, then every 12 h: 11 attempts over
// about 2.9 days (api.md: 3 days), and the delivery is failed after the
// 11th.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES } from '@/accounts/accounts-shared';
import { queryRows } from '@/database/database-contract';
import { AppError, createAppError } from '@/errors/app-error';
import { openEventSnapshot } from '@/events/events-contract';
import { safeFetch } from '@/fetch/fetch-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { buildWebhookBody, PAYLOAD_STYLES, type ClaimedEvent } from '@/webhooks/build-webhook-body';
import { MAX_DELIVERY_ATTEMPTS, WEBHOOK_QUEUE_NAME } from '@/webhooks/webhooks-contract';
import { runAsQueue, type WebhookDeps } from '@/webhooks/webhook-deps';

export const MAX_RESPONSE_BYTES = 256 * 1024;

// Seconds to wait after a failed attempt n before attempt n + 1.
const RETRY_DELAYS_SECONDS: readonly number[] = [60, 300, 1800, 7200, 21_600, 43_200, 43_200, 43_200, 43_200, 43_200];

function readRetryDelaySeconds(failedAttempt: number): number | null {
  if (failedAttempt >= MAX_DELIVERY_ATTEMPTS) return null;
  return RETRY_DELAYS_SECONDS[failedAttempt - 1] ?? null;
}

const claimSchema = z.object({
  event_id: z.string(), event_type: z.string(), mode: z.enum(MODES), account_id: z.string(), object_id: z.string(),
  request_id: z.string().nullable(), api_version: z.string(), event_created_at: z.coerce.date(), snapshot_sealed: z.string().nullable(),
  request_data_key_wrapped: z.string().nullable(), request_key_version: z.number().int().nullable(), endpoint_id: z.string(), url: z.string(),
  payload_style: z.enum(PAYLOAD_STYLES), static_ip: z.boolean(), secret_wrapped: z.string(), secret_key_version: z.number().int(),
  previous_secret_wrapped: z.string().nullable(), previous_key_version: z.number().int().nullable(),
});
type Claim = z.infer<typeof claimSchema>;

export type DeliveryAttempt = { readonly deliveryID: string; readonly attempt: number };

async function claimAttempt(deps: WebhookDeps, attempt: DeliveryAttempt): Promise<Claim | null> {
  const rows = await runAsQueue(deps, async (tx) => queryRows(tx, sql`select * from delivery_claim(${attempt.deliveryID}::uuid, ${attempt.attempt})`));
  return rows[0] === undefined ? null : claimSchema.parse(rows[0]);
}

async function openSnapshot(deps: WebhookDeps, claim: Claim): Promise<Record<string, unknown> | null> {
  if (claim.snapshot_sealed === null || claim.request_id === null || claim.request_data_key_wrapped === null || claim.request_key_version === null) return null;
  const sealing = {
    accountID: claim.account_id, mode: claim.mode, subjectID: claim.request_id, dataKeyWrapped: claim.request_data_key_wrapped, keyVersion: claim.request_key_version,
  };
  return openEventSnapshot(deps.vault, sealing, { eventID: claim.event_id, sealed: claim.snapshot_sealed });
}

function toClaimedEvent(claim: Claim): ClaimedEvent {
  return { eventID: claim.event_id, type: claim.event_type, livemode: claim.mode === 'live', objectID: claim.object_id, apiVersion: claim.api_version, createdAt: claim.event_created_at };
}

async function buildSignedRequest(deps: WebhookDeps, claim: Claim): Promise<{ readonly headers: Record<string, string>; readonly body: string }> {
  const body = buildWebhookBody(claim.payload_style, toClaimedEvent(claim), await openSnapshot(deps, claim));
  const timestamp = Math.floor(deps.clock.now().getTime() / 1000);
  const endpoint = { accountID: claim.account_id, mode: claim.mode, subjectID: claim.endpoint_id };
  const message = { id: claim.event_id, timestamp, body };
  // During a rotation's overlap both secrets sign, as Standard Webhooks
  // allows: space-separated signatures, any one of which verifies.
  const secrets = [{ secretWrapped: claim.secret_wrapped, keyVersion: claim.secret_key_version }];
  if (claim.previous_secret_wrapped !== null && claim.previous_key_version !== null) {
    secrets.push({ secretWrapped: claim.previous_secret_wrapped, keyVersion: claim.previous_key_version });
  }
  const signatures = await Promise.all(secrets.map(async (secret) => deps.vault.signWebhook({ endpoint, ...secret, message })));
  const signature = signatures.join(' ');
  return {
    body,
    headers: {
      'content-type': 'application/json', 'user-agent': 'paperfulpost-webhooks/1', 'paperful-version': claim.api_version,
      'webhook-id': claim.event_id, 'webhook-timestamp': String(timestamp), 'webhook-signature': signature,
    },
  };
}

// The endpoint's status code, or null when nothing answered (refused URL,
// network error, timeout, or no relay for a static IP endpoint).
async function send(deps: WebhookDeps, claim: Claim, signed: { readonly headers: Record<string, string>; readonly body: string }): Promise<number | null> {
  const body = new TextEncoder().encode(signed.body);
  try {
    if (claim.static_ip) {
      if (deps.relay === null) throw createAppError('ERR_FEATURE_UNAVAILABLE');
      return (await deps.relay.send({ url: claim.url, headers: signed.headers, body })).status;
    }
    const answer = await safeFetch(claim.url, {
      fetcher: deps.fetcher, ownHosts: deps.ownHosts, maxBytes: MAX_RESPONSE_BYTES, redirects: 'refuse', init: { method: 'POST', headers: signed.headers, body },
    });
    return answer.status;
  } catch (error) {
    logEvent({ level: 'error', code: error instanceof AppError ? error.code : 'ERR_URL_FETCH_FAILED', queue: WEBHOOK_QUEUE_NAME });
    logDebugCause(error);
    return null;
  }
}

// Records the outcome and, when another attempt is due, queues it in the
// same transaction, so a queue failure leaves the attempt claimed (and
// taken again by the redelivered message after 2 minutes) instead of
// silently ending the schedule.
async function finishAttempt(deps: WebhookDeps, attempt: DeliveryAttempt, status: number | null): Promise<void> {
  const succeeded = status !== null && status >= 200 && status < 300;
  const delay = succeeded ? null : readRetryDelaySeconds(attempt.attempt);
  const nextAt = delay === null ? null : new Date(deps.clock.now().getTime() + delay * 1000);
  await runAsQueue(deps, async (tx) => {
    const rows = await queryRows(tx, sql`select delivery_finish(${attempt.deliveryID}::uuid, ${attempt.attempt}, ${status}, ${succeeded}, ${nextAt?.toISOString() ?? null}::timestamptz) as applied`);
    const applied = z.object({ applied: z.boolean() }).parse(rows[0]).applied;
    if (applied && delay !== null) {
      await deps.queue.sendBatch([{ body: { kind: 'delivery', deliveryID: attempt.deliveryID, attempt: attempt.attempt + 1 }, delaySeconds: delay }]);
    }
  });
}

export async function deliverWebhook(deps: WebhookDeps, attempt: DeliveryAttempt): Promise<void> {
  const claim = await claimAttempt(deps, attempt);
  if (claim === null) return;
  const signed = await buildSignedRequest(deps, claim);
  await finishAttempt(deps, attempt, await send(deps, claim, signed));
}
