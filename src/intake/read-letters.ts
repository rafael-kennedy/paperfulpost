// The mail stand-in's letters (plan 0002, unit 5p, R4-6), viewable only
// from the intake-dev Worker: the list of stored letters and one letter's
// PDF, opened through the vault under its request's key.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { runIntakeTransaction, type IntakeDeps } from '@/intake/intake-context';
import { openLetter } from '@/mail/mail-contract';
import type { SealingContext } from '@/vault/vault-contract';

const letterRowSchema = z.object({
  request_id: z.string(), account_id: z.string(), mail_tracking_id: z.string().nullable(), letter_object_key: z.string(),
  data_key_wrapped: z.string(), key_version: z.number().int(),
});

export type LetterSummary = { readonly request_id: string; readonly tracking_id: string | null };

async function selectLetters(deps: IntakeDeps, requestID: string | null): Promise<z.infer<typeof letterRowSchema>[]> {
  const rows = await runIntakeTransaction(deps, null, async (tx) => queryRows(tx, sql`select * from intake_letters(${requestID})`));
  return rows.map((row) => letterRowSchema.parse(row));
}

export async function listLetters(deps: IntakeDeps): Promise<LetterSummary[]> {
  return (await selectLetters(deps, null)).map((row) => ({ request_id: row.request_id, tracking_id: row.mail_tracking_id }));
}

export async function readLetter(deps: IntakeDeps, requestID: string): Promise<Uint8Array> {
  const row = (await selectLetters(deps, requestID))[0];
  if (row === undefined) throw createAppError('ERR_NOT_FOUND');
  const sealing: SealingContext = {
    accountID: row.account_id, mode: 'test', subjectID: row.request_id, dataKeyWrapped: row.data_key_wrapped, keyVersion: row.key_version,
  };
  return openLetter(deps, sealing, row.letter_object_key);
}
