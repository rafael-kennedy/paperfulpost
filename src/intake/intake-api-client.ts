// The intake screens' calls, through the console's one door (staff-api.ts),
// each answer parsed with the shared schema before a screen sees it.
import { z } from 'zod';
import {
  checkSheetSchema, intakeAnswerSchema, workListSchema, type AttestBody, type CONTENT_RESULTS, type CorrectionBody, type Crop, type FIELD_RESULTS,
  type PostageKind, type ReturnAddress,
} from '@/intake/intake-shared';
import { staffAPI } from '@/web/staff-api';

const intakeStateSchema = intakeAnswerSchema.extend({ failed: z.array(z.number().int()).optional(), matched: z.boolean().optional() });
export type IntakeState = z.infer<typeof intakeStateSchema>;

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
const reopenedSchema = z.object({ reopened: z.boolean() });

// What the receiver reads off the envelope; null where there is nothing.
export type EnvelopeDetails = {
  readonly postmarkDate: string | null;
  readonly postmarkText: string | null;
  readonly postageKind: PostageKind | null;
  readonly returnAddress: ReturnAddress | null;
};
export type Opening = { readonly pickupID: string; readonly envelope: ChosenFile; readonly files: readonly ChosenFile[]; readonly details: EnvelopeDetails };
type TypedHint = { readonly scanPage: number; readonly hint: string; readonly requestID: string | null };

const get = async <T>(path: string, schema: z.ZodType<T>) => staffAPI.get(path, schema);
const post = async <T>(path: string, call: { readonly body: unknown; readonly schema: z.ZodType<T> }) => staffAPI.post({ path, body: call.body }, call.schema);

export const intakeAPI = {
  listWork: async () => get('/intakes', workListSchema),
  read: async (intakeID: string) => get(`/intakes/${intakeID}`, intakeStateSchema),
  release: async (intakeID: string) => post(`/intakes/${intakeID}/release`, { body: {}, schema: releasedSchema }),
  split: async (intakeID: string) => post(`/intakes/${intakeID}/split`, { body: {}, schema: outcomeSchema }),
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
  attest: async (intakeID: string, body: AttestBody) => post(`/intakes/${intakeID}/attest`, { body, schema: intakeStateSchema }),
  correct: async (intakeID: string, body: CorrectionBody) => post(`/intakes/${intakeID}/correct`, { body, schema: seqSchema }),
  reopen: async (intakeID: string, staffID: string) => post(`/intakes/${intakeID}/reopen`, { body: { staff_id: staffID }, schema: reopenedSchema }),
};
