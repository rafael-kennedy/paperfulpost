// The custody timeline route, and the receipt key sets at /.well-known/,
// which anyone may read: a receipt is verified offline against them.
import { createRoute, z } from '@hono/zod-openapi';
import { Hono } from 'hono';
import { ERROR_RESPONSES, idParamsSchema, jsonResponse } from '@/api-kit/api-schemas';
import { createRouteApp } from '@/api-kit/create-route-app';
import { readAccountScope, runAccountTransaction, type APIHonoEnv } from '@/api-kit/api-context';
import { readCustodyTimeline } from '@/receipts/read-custody-timeline';
import { RECEIPT_KEY_SET_PATHS } from '@/receipts/receipts-shared';

const CUSTODY_ACTOR_KINDS = ['account', 'staff', 'carrier', 'system'] as const;

const reviewSchema = z.object({
  answer: z.string().openapi({ description: 'signed, blank_field, content_mismatch, unreadable or refused.' }),
  blank_fields: z.array(z.number().int()).openapi({ description: 'The positions of the blank fields, for blank_field; empty otherwise.' }),
}).openapi('CustodyReview');

const correctionSchema = z.object({ value: reviewSchema, previous: reviewSchema }).openapi('CustodyCorrection');

const custodyEventSchema = z.object({
  seq: z.number().int().openapi({ description: 'Position in the request\'s chain, from 1.' }),
  type: z.string().openapi({ example: 'request.reviewed' }),
  created: z.string().openapi({ format: 'date-time' }),
  actor: z.enum(CUSTODY_ACTOR_KINDS).openapi({ description: 'account: your key or dashboard; staff: one of our staff; carrier: the mail carrier\'s tracking; system: paperfulpost itself.' }),
  role: z.string().nullable().openapi({ description: 'The staff role that acted (staff or admin); null for other actors.' }),
  corrects_seq: z.number().int().nullable().openapi({ description: 'For a correction, the seq of the entry it corrects. That entry stays as it was.' }),
  correction: correctionSchema.nullable(),
  details: z.record(z.string(), z.unknown()).openapi({ description: 'IDs, codes and results the entry recorded. Never personal data or scan content; hashes only for traceability accounts.' }),
  hash: z.string().nullable().openapi({ description: 'Traceability accounts only: SHA-256 of prev_hash and the entry (see the receipt verification guide).' }),
  prev_hash: z.string().nullable(),
}).openapi('CustodyEvent');

const custodyTimelineSchema = z.object({
  object: z.literal('custody_timeline'),
  signature_request: z.string(),
  livemode: z.boolean(),
  events: z.array(custodyEventSchema),
  receipt: z.string().nullable().openapi({ description: 'Traceability accounts only: the signed receipt (a compact JWS), once the request is final.' }),
  receipt_addenda: z.array(z.string()).openapi({ description: 'Signed addenda for entries after the receipt, oldest first.' }),
}).openapi('CustodyTimeline');

const custodyEventsRoute = createRoute({
  method: 'get', path: '/v1/signature_requests/{id}/custody_events', tags: ['Signature requests'], operationId: 'retrieveCustodyTimeline',
  summary: 'Retrieve the custody timeline',
  description: 'Every custody entry of the request, oldest first: what happened, when, who acted and in which staff role, and each correction beside the entry it corrects. Traceability accounts also get each entry\'s hash, the signed receipt once the request is final, and signed addenda for later entries.',
  request: { params: idParamsSchema('sr') },
  responses: { 200: jsonResponse('The custody timeline.', custodyTimelineSchema), ...ERROR_RESPONSES },
});

export function createCustodyRoutes() {
  const app = createRouteApp();
  app.openapi(custodyEventsRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await runAccountTransaction(readAccountScope(c), async (tx) => readCustodyTimeline(tx, id)), 200);
  });
  return app;
}

// Old public keys stay listed after a rotation, so old receipts still
// verify. The two sets never share a key.
const KEY_SET_MAX_AGE_SECONDS = 300;

export function createReceiptKeySetRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.get(RECEIPT_KEY_SET_PATHS.live, (c) => {
    c.header('cache-control', `public, max-age=${String(KEY_SET_MAX_AGE_SECONDS)}`);
    return c.json({ keys: c.var.deps.receiptKeySets.live });
  });
  app.get(RECEIPT_KEY_SET_PATHS.test, (c) => {
    c.header('cache-control', `public, max-age=${String(KEY_SET_MAX_AGE_SECONDS)}`);
    return c.json({ keys: c.var.deps.receiptKeySets.test });
  });
  return app;
}
