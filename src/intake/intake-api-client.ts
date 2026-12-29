// The intake screens' calls, through the console's one door (staff-api.ts),
// each answer parsed with the shared schema before a screen sees it.
import { z } from 'zod';
import { checkSheetSchema, intakeAnswerSchema, workListSchema, type AttestBody, type Crop, type ReviewBody } from '@/intake/intake-shared';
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

const outcomeSchema = z.object({ outcome: z.string() });
const releasedSchema = z.object({ released: z.boolean() });

export type Opening = { readonly envelope: ChosenFile; readonly files: readonly ChosenFile[]; readonly postmarkDate: string | null };
type TypedHint = { readonly scanPage: number; readonly hint: string; readonly requestID: string | null };

const get = async <T>(path: string, schema: z.ZodType<T>) => staffAPI.get(path, schema);
const post = async <T>(path: string, call: { readonly body: unknown; readonly schema: z.ZodType<T> }) => staffAPI.post({ path, body: call.body }, call.schema);

export const intakeAPI = {
  listWork: async () => get('/intakes', workListSchema),
  read: async (intakeID: string) => get(`/intakes/${intakeID}`, intakeStateSchema),
  release: async (intakeID: string) => post(`/intakes/${intakeID}/release`, { body: {}, schema: releasedSchema }),
  open: async (opening: Opening) => post('/intakes', {
    body: { envelope: encodeFile(opening.envelope), files: opening.files.map(encodeFile), postmark_date: opening.postmarkDate },
    schema: intakeStateSchema,
  }),
  match: async (intakeID: string, crops: readonly Crop[]) => post(`/intakes/${intakeID}/match`, { body: { crops }, schema: intakeStateSchema }),
  matchHint: async (intakeID: string, typed: TypedHint) =>
    post(`/intakes/${intakeID}/hint`, { body: { scan_page: typed.scanPage, hint: typed.hint, request_id: typed.requestID }, schema: intakeStateSchema }),
  finishScan: async (intakeID: string) => post(`/intakes/${intakeID}/finish`, { body: {}, schema: outcomeSchema }),
  claim: async (intakeID: string) => post(`/intakes/${intakeID}/claim`, { body: {}, schema: intakeStateSchema }),
  readCheckSheet: async (intakeID: string, requestID: string) => get(`/intakes/${intakeID}/requests/${requestID}`, checkSheetSchema),
  review: async (intakeID: string, body: ReviewBody) => post(`/intakes/${intakeID}/review`, { body, schema: intakeStateSchema }),
  attest: async (intakeID: string, body: AttestBody) => post(`/intakes/${intakeID}/attest`, { body, schema: intakeStateSchema }),
};
