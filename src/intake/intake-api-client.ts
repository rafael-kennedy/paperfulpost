// The intake screens' one fetch boundary (a recorded rule 29 exception like
// signer-api-client.ts). Same-origin JSON POSTs, which the staff Worker's
// checkCSRF requires; every answer is parsed with the shared schema before
// a screen sees it.
import { z } from 'zod';
import {
  checkSheetSchema, errorAnswerSchema, INTAKE_API_PATH, intakeAnswerSchema, workListSchema, type CONTENT_RESULTS, type Crop, type FIELD_RESULTS,
  type PostageKind, type ReturnAddress,
} from '@/intake/intake-shared';

const intakeStateSchema = intakeAnswerSchema.extend({ failed: z.array(z.number().int()).optional(), matched: z.boolean().optional() });
export type IntakeState = z.infer<typeof intakeStateSchema>;

export type APIAnswer<T> = { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'error'; readonly code: string };

async function readAnswer<T>(response: Response, schema: z.ZodType<T>): Promise<APIAnswer<T>> {
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = schema.safeParse(body);
    return parsed.success ? { kind: 'ok', value: parsed.data } : { kind: 'error', code: 'ERR_INTERNAL' };
  }
  const error = errorAnswerSchema.safeParse(body);
  return { kind: 'error', code: error.success ? error.data.error : 'ERR_INTERNAL' };
}

async function get<T>(path: string, schema: z.ZodType<T>): Promise<APIAnswer<T>> {
  try {
    return await readAnswer(await fetch(`${INTAKE_API_PATH}${path}`, { credentials: 'same-origin' }), schema);
  } catch {
    return { kind: 'error', code: 'ERR_INTERNAL' };
  }
}

async function post<T>(path: string, call: { readonly body: unknown; readonly schema: z.ZodType<T> }): Promise<APIAnswer<T>> {
  try {
    const response = await fetch(`${INTAKE_API_PATH}${path}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(call.body),
    });
    return await readAnswer(response, call.schema);
  } catch {
    return { kind: 'error', code: 'ERR_INTERNAL' };
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

export type ChosenFile = { readonly name: string; readonly bytes: Uint8Array };

function encodeFile(file: ChosenFile) {
  return { name: file.name, data_base64: encodeBase64(file.bytes) };
}

const idSchema = z.object({ id: z.string() });
const outcomeSchema = z.object({ outcome: z.string() });
const stepSchema = z.object({ step: z.string().nullable() });
const seqSchema = z.object({ seq: z.number().int() });
const releasedSchema = z.object({ released: z.boolean() });
const urlSchema = z.object({ url: z.url() });

// What the receiver reads off the envelope; null where there is nothing.
export type EnvelopeDetails = {
  readonly postmarkDate: string | null;
  readonly postmarkText: string | null;
  readonly postageKind: PostageKind | null;
  readonly returnAddress: ReturnAddress | null;
};
export type Opening = { readonly pickupID: string; readonly envelope: ChosenFile; readonly files: readonly ChosenFile[]; readonly details: EnvelopeDetails };
export type DocumentView = { readonly scanPage: number | null; readonly kind: 'upload' | 'envelope' | 'scan' | 'stamped' };
type TypedHint = { readonly scanPage: number; readonly hint: string; readonly requestID: string | null };

export const intakeAPI = {
  listWork: async () => get('/intakes', workListSchema),
  read: async (intakeID: string) => get(`/intakes/${intakeID}`, intakeStateSchema),
  release: async (intakeID: string) => post(`/intakes/${intakeID}/release`, { body: {}, schema: releasedSchema }),
  split: async (intakeID: string) => post(`/intakes/${intakeID}/split`, { body: {}, schema: outcomeSchema }),
  view: async (intakeID: string, view: DocumentView) =>
    post(`/intakes/${intakeID}/view`, { body: { scan_page: view.scanPage, kind: view.kind }, schema: urlSchema }),
  logPickup: async (pickup: { readonly box: string; readonly envelopeCount: number }) =>
    post('/pickups', { body: { box: pickup.box, envelope_count: pickup.envelopeCount }, schema: idSchema }),
  open: async (opening: Opening) => post('/intakes', {
    body: {
      pickup_id: opening.pickupID, envelope: encodeFile(opening.envelope), files: opening.files.map(encodeFile),
      postmark_date: opening.details.postmarkDate, postmark_text: opening.details.postmarkText, postage_kind: opening.details.postageKind,
      return_address: opening.details.returnAddress,
    },
    schema: intakeStateSchema,
  }),
  match: async (intakeID: string, crops: readonly Crop[]) => post(`/intakes/${intakeID}/match`, { body: { crops }, schema: intakeStateSchema }),
  matchHint: async (intakeID: string, typed: TypedHint) =>
    post(`/intakes/${intakeID}/hint`, { body: { scan_page: typed.scanPage, hint: typed.hint, request_id: typed.requestID }, schema: intakeStateSchema }),
  finishScan: async (intakeID: string) => post(`/intakes/${intakeID}/finish`, { body: {}, schema: outcomeSchema }),
  claim: async (intakeID: string) => post(`/intakes/${intakeID}/claim`, { body: {}, schema: intakeStateSchema }),
  recordOutcome: async (intakeID: string, decided: { readonly requestID: string; readonly outcome: 'signed' | 'refused' }) =>
    post(`/intakes/${intakeID}/outcome`, { body: { request_id: decided.requestID, outcome: decided.outcome }, schema: intakeStateSchema }),
  submit: async (intakeID: string) => post(`/intakes/${intakeID}/submit`, { body: {}, schema: stepSchema }),
  readCheckSheet: async (intakeID: string, requestID: string) => get(`/intakes/${intakeID}/requests/${requestID}`, checkSheetSchema),
  checkContent: async (intakeID: string, check: { readonly requestID: string; readonly scanPage: number; readonly result: (typeof CONTENT_RESULTS)[number] }) =>
    post(`/intakes/${intakeID}/content`, { body: { request_id: check.requestID, scan_page: check.scanPage, result: check.result }, schema: seqSchema }),
  checkField: async (intakeID: string, check: { readonly requestID: string; readonly position: number; readonly result: (typeof FIELD_RESULTS)[number] }) =>
    post(`/intakes/${intakeID}/field`, { body: { request_id: check.requestID, position: check.position, result: check.result }, schema: seqSchema }),
};
