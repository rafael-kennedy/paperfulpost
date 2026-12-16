// The dev intake page's one fetch boundary (plan 0002, unit 5p, R4-1; a
// recorded rule 29 exception like signer-api-client.ts). Same-origin JSON
// POSTs, which the Worker's checkCSRF requires; every answer is parsed with
// the shared schema before the page sees it.
import {
  errorAnswerSchema, INTAKE_API_PATH, intakeAnswerSchema, refusedAnswerSchema, type Crop,
} from '@/intake/intake-shared';
import { z } from 'zod';

const okSchema = intakeAnswerSchema.extend({ failed: z.array(z.number().int()).optional(), matched: z.boolean().optional() });
export type IntakeState = z.infer<typeof okSchema>;

export type IntakeCall =
  | { readonly kind: 'ok'; readonly intake: IntakeState }
  | { readonly kind: 'refused'; readonly requests: readonly string[] }
  | { readonly kind: 'error'; readonly code: string };

async function readAnswer(response: Response): Promise<IntakeCall> {
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const parsed = okSchema.safeParse(body);
    return parsed.success ? { kind: 'ok', intake: parsed.data } : { kind: 'error', code: 'ERR_INTERNAL' };
  }
  const refused = refusedAnswerSchema.safeParse(body);
  if (refused.success) return { kind: 'refused', requests: refused.data.requests };
  const error = errorAnswerSchema.safeParse(body);
  return { kind: 'error', code: error.success ? error.data.error : 'ERR_INTERNAL' };
}

async function post(path: string, body: unknown): Promise<IntakeCall> {
  try {
    const response = await fetch(`${INTAKE_API_PATH}${path}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return await readAnswer(response);
  } catch {
    return { kind: 'error', code: 'ERR_INTERNAL' };
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

export const intakeAPI = {
  upload: async (files: readonly { readonly name: string; readonly bytes: Uint8Array }[]): Promise<IntakeCall> =>
    post('/intakes', { files: files.map((file) => ({ name: file.name, data_base64: encodeBase64(file.bytes) })) }),
  match: async (intakeID: string, crops: readonly Crop[]): Promise<IntakeCall> => post(`/intakes/${intakeID}/match`, { crops }),
  matchHint: async (intakeID: string, typed: { readonly scanPage: number; readonly hint: string; readonly requestID: string | null }): Promise<IntakeCall> =>
    post(`/intakes/${intakeID}/hint`, { scan_page: typed.scanPage, hint: typed.hint, request_id: typed.requestID }),
  complete: async (intakeID: string, outcome: 'signed' | 'refused'): Promise<IntakeCall> => post(`/intakes/${intakeID}/complete`, { outcome }),
  discard: async (intakeID: string): Promise<IntakeCall> => post(`/intakes/${intakeID}/discard`, {}),
  listLetters: async (): Promise<{ readonly request_id: string; readonly tracking_id: string | null }[]> => {
    const response = await fetch(`${INTAKE_API_PATH}/letters`, { credentials: 'same-origin' }).catch(() => null);
    const parsed = z.object({ data: z.array(z.object({ request_id: z.string(), tracking_id: z.string().nullable() })) }).safeParse(await response?.json().catch(() => null));
    return parsed.success ? parsed.data.data : [];
  },
};
