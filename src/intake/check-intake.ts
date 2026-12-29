// The verifier's checks of one request of a claimed intake: the check
// sheet (pages and fields, each field with its page's stamp transform),
// a content result per page and a result per signature field. Each runs
// as the signed-in staff member through staff_* functions, which take the
// role, the claim, the step and the frozen-account rule from the
// database.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { CONTENT_RESULTS, FIELD_RESULTS, checkSheetSchema, type CheckSheet } from '@/intake/intake-shared';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';

const seqRowSchema = z.object({ seq: z.number().int() });

export async function readCheckSheet(call: StaffCall, intakeID: string, requestID: string): Promise<CheckSheet> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_check_sheet(${intakeID}, ${requestID})`));
  if (rows[0] === undefined) throw createAppError('ERR_NOT_FOUND');
  return checkSheetSchema.parse(rows[0]);
}

type ContentCheck = { readonly requestID: string; readonly scanPage: number; readonly result: (typeof CONTENT_RESULTS)[number] };

// Answers the custody seq of the entry, which a correction names.
export async function recordContentCheck(call: StaffCall, intakeID: string, check: ContentCheck): Promise<number> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) =>
    queryRows(tx, sql`select staff_content_check(${intakeID}, ${check.requestID}, ${check.scanPage}, ${check.result}) as seq`));
  return seqRowSchema.parse(rows[0]).seq;
}

type FieldCheck = { readonly requestID: string; readonly position: number; readonly result: (typeof FIELD_RESULTS)[number] };

export async function recordFieldCheck(call: StaffCall, intakeID: string, check: FieldCheck): Promise<number> {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) =>
    queryRows(tx, sql`select staff_field_check(${intakeID}, ${check.requestID}, ${check.position}, ${check.result}) as seq`));
  return seqRowSchema.parse(rows[0]).seq;
}

// An admin re-opens a split intake for a verifier's correction.
export async function reopenForCorrection(call: StaffCall, intakeID: string, staffID: string): Promise<void> {
  await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_assign_for_correction(${intakeID}, ${staffID})`));
}
