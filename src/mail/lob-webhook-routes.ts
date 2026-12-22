// POST /webhooks/lob/{test|live}: Lob's letter tracking events, one
// endpoint per mode, each checked with that mode's webhook secret before
// any database call, after a rate limit by connection. No API key: the
// signature is the caller's proof. Each event is applied once, as
// pfp_provider, in one transaction: its ID is claimed, the request named
// by the letter's metadata is bound, and the event is kept for
// tracking.outbound and moves the request only forward (read-lob-event.ts).
// An event for a request that has left the outbound leg, a canceled one
// included, is kept as tracking and custody only.
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import type { APIHonoEnv } from '@/api-kit/api-context';
import { DAY } from '@/clock/clock-contract';
import { queryRows, runInTransaction, type AppTransaction } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import { createAppError } from '@/errors/app-error';
import type { MarkerStore } from '@/events/events-contract';
import { logEvent, METRIC_LOB_EVENT_REFUSED, type LobEventRefusal } from '@/logging/logging-contract';
import { parseLobEvent, recordOutboundEvent, verifyLobSignature, type LobEvent } from '@/mail/mail-contract';
import { readLobEvent } from '@/mail/read-lob-event';
import { bindLobRequest, type SendLetterDeps } from '@/mail/send-letter-task';
import { ALERT_LOB_SIGNATURE_FAILED } from '@/ops-alerts/ops-alerts-shared';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

// A letter event carries the letter object; a few kilobytes.
const MAX_LOB_EVENT_BYTES = 256 * 1024;
// provider_events rows are deleted 90 days after they arrive.
const PROVIDER_EVENT_RETENTION_DAYS = 90;

type LobEventDeps = Pick<SendLetterDeps, 'providerDatabase' | 'queue' | 'vault' | 'clock' | 'outboxMarker' | 'alertOperator'> & {
  readonly deadlines: MarkerStore;
  // Each mode's webhook secret; null where that mode has no Lob webhook.
  readonly lobWebhookSecrets: Readonly<Record<Mode, string | null>>;
};

function refuse(reason: LobEventRefusal): void {
  logEvent({ level: 'info', metric: METRIC_LOB_EVENT_REFUSED, reason });
}

function parseWebhookMode(raw: string | undefined): Mode {
  const mode = MODES.find((candidate) => candidate === raw);
  if (mode === undefined) throw createAppError('ERR_ROUTE_NOT_FOUND');
  return mode;
}

const claimSchema = z.object({ claimed: z.boolean() });

// The event's outbox rows to send after commit.
async function applyClaimed(tx: AppTransaction, deps: LobEventDeps, delivery: { readonly mode: Mode; readonly event: LobEvent }): Promise<string[]> {
  const { mode, event } = delivery;
  if (event.requestID === null) { refuse('unknown_request'); return []; }
  const request = await bindLobRequest(tx, { requestID: event.requestID, mode });
  if (request === null) { refuse('unknown_request'); return []; }
  if (request.mail_tracking_id !== null && event.letterID !== null && request.mail_tracking_id !== event.letterID) { refuse('other_letter'); return []; }
  const action = readLobEvent(event.type, { status: request.status, statusDetail: request.status_detail });
  if (action.kind === 'ignore') return [];
  const requestID = event.requestID;
  await recordOutboundEvent(tx, { mode, requestID, lobEventID: event.eventID, type: event.type, occurredAt: event.occurredAt });
  const custody = { lob_event: event.type, lob_event_id: event.eventID };
  if (action.step === null) {
    await tx.execute(sql`select custody_append(${requestID}, 'letter.tracking', ${JSON.stringify(custody)}::jsonb)`);
    return [];
  }
  const recorded = await transitionSignatureRequest(tx, deps, { requestID, ...action.step, outcome: null, source: 'mail', custody });
  return [recorded.outboxID];
}

async function applyLobEvent(deps: LobEventDeps, delivery: { readonly mode: Mode; readonly event: LobEvent }): Promise<void> {
  const outboxIDs = await runInTransaction(deps.providerDatabase, { role: 'pfp_provider', apiKeyHMAC: null, clockOverride: deps.clock.override() }, async (tx) => {
    const rows = await queryRows(tx, sql`select lob_event_claim(${delivery.event.eventID}, ${delivery.event.type}) as claimed`);
    if (!claimSchema.parse(rows[0]).claimed) { refuse('duplicate'); return []; }
    const now = deps.clock.now();
    await putDeadlineMarker(deps.deadlines, { dueAt: new Date(now.getTime() + PROVIDER_EVENT_RETENTION_DAYS * DAY), granularity: 'day' }, now);
    return applyClaimed(tx, deps, delivery);
  });
  await enqueueOutboxRows(deps.queue, outboxIDs);
}

type Delivery = { readonly mode: Mode; readonly payload: string; readonly signature: string | null; readonly timestamp: string | null };

async function receiveLobWebhook(deps: LobEventDeps, delivery: Delivery): Promise<void> {
  const secret = deps.lobWebhookSecrets[delivery.mode];
  if (secret === null) throw createAppError('ERR_CONFIG_INVALID');
  const { payload, signature, timestamp } = delivery;
  if (!await verifyLobSignature({ secret, payload, signature, timestamp, now: deps.clock.now() })) {
    refuse('signature');
    await deps.alertOperator(ALERT_LOB_SIGNATURE_FAILED, { mode: delivery.mode });
    throw createAppError('ERR_INVALID_REQUEST');
  }
  await applyLobEvent(deps, { mode: delivery.mode, event: parseLobEvent(payload) });
}

export function createLobWebhookRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.post('/webhooks/lob/:mode', async (c) => {
    const deps = c.var.deps;
    await enforceRateLimit(deps.rateLimiter, RATE_LIMIT_RULES.RL_PROVIDER_WEBHOOK, c.req.header('cf-connecting-ip') ?? 'unknown');
    const mode = parseWebhookMode(c.req.param('mode'));
    if (Number(c.req.header('content-length') ?? 0) > MAX_LOB_EVENT_BYTES) throw createAppError('ERR_INVALID_REQUEST');
    const payload = await c.req.text();
    if (payload.length > MAX_LOB_EVENT_BYTES) throw createAppError('ERR_INVALID_REQUEST');
    await receiveLobWebhook(deps, {
      mode, payload, signature: c.req.header('lob-signature') ?? null, timestamp: c.req.header('lob-signature-timestamp') ?? null,
    });
    return c.json({ received: true }, 200);
  });
  return app;
}
