// The current intake as the Worker and the page see it (intake_read), and
// the answer the page gets.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { runIntakeTransaction, type IntakeDeps } from '@/intake/intake-context';
import { INTAKE_API_PATH, INTAKE_STATES, type IntakeAnswer } from '@/intake/intake-shared';
import { SCAN_KINDS } from '@/pdf-worker/pdf-worker-contract';

const intakeRowSchema = z.object({
  intake_id: z.string(),
  state: z.enum(INTAKE_STATES),
  request_id: z.string().nullable(),
  data_key_wrapped: z.string().nullable(),
  key_version: z.number().int(),
  sources: z.array(z.object({ object_key: z.string(), kind: z.enum(SCAN_KINDS), pages: z.number().int().min(1) })),
  scan_page_count: z.number().int(),
  pages: z.array(z.object({ scan_page: z.number().int(), page: z.number().int(), match_method: z.enum(['qr', 'manual_code']) })),
  missing_pages: z.number().int().nullable(),
});
export type IntakeRow = z.infer<typeof intakeRowSchema>;

export async function selectIntake(tx: AppTransaction): Promise<IntakeRow> {
  const row = (await queryRows(tx, sql`select * from intake_read()`))[0];
  if (row === undefined) throw createAppError('ERR_NOT_FOUND');
  return intakeRowSchema.parse(row);
}

async function hasResult(tx: AppTransaction): Promise<boolean> {
  return (await queryRows(tx, sql`select file_id from intake_result()`)).length > 0;
}

export async function readIntake(deps: IntakeDeps, intakeID: string): Promise<IntakeAnswer> {
  return runIntakeTransaction(deps, intakeID, async (tx) => {
    const row = await selectIntake(tx);
    const result = row.state === 'completed' && (await hasResult(tx));
    return {
      id: row.intake_id, state: row.state, scan_page_count: row.scan_page_count, request_id: row.request_id, pages: row.pages,
      missing_pages: row.request_id === null ? null : row.missing_pages,
      result_url: result ? `${INTAKE_API_PATH}/intakes/${row.intake_id}/result.pdf` : null,
    };
  });
}
