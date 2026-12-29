// The intake as its holder sees it (staff_intake_read), the work list,
// and claiming, releasing and re-opening an intake.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { INTAKE_STATES, INTAKE_STEPS, intakeAnswerSchema, type IntakeAnswer } from '@/intake/intake-shared';
import { runStaffTransaction, type StaffCall } from '@/staff/staff-contract';

const intakeRowSchema = z.object({
  intake_id: z.string(),
  state: z.enum(INTAKE_STATES),
  step: z.enum(INTAKE_STEPS).nullable(),
  scan_page_count: z.number().int(),
  scanned: z.boolean(),
  source_pages: z.array(z.number().int()),
  pages: intakeAnswerSchema.shape.pages,
  requests: intakeAnswerSchema.shape.requests,
});

const workRowSchema = z.object({ intake_id: z.string(), step: z.enum(INTAKE_STEPS), created_at: z.union([z.date(), z.string()]), held: z.boolean(), held_by_me: z.boolean() });

export async function readIntake(call: StaffCall, intakeID: string): Promise<IntakeAnswer> {
  const found = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_intake_read(${intakeID})`));
  if (found[0] === undefined) throw createAppError('ERR_NOT_FOUND');
  const row = intakeRowSchema.parse(found[0]);
  return { id: row.intake_id, state: row.state, step: row.step, scan_page_count: row.scan_page_count, scanned: row.scanned, source_pages: row.source_pages, pages: row.pages, requests: row.requests };
}

export async function listWork(call: StaffCall) {
  const rows = await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select * from staff_work_list()`));
  return rows.map((raw) => {
    const row = workRowSchema.parse(raw);
    return { intake_id: row.intake_id, step: row.step, created: new Date(row.created_at).toISOString(), held: row.held, held_by_me: row.held_by_me };
  });
}

export async function claimIntake(call: StaffCall, intakeID: string): Promise<void> {
  await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_claim_intake(${intakeID}) as step`));
}

export async function releaseIntake(call: StaffCall, intakeID: string): Promise<void> {
  await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_release_intake(${intakeID})`));
}

// An admin takes back a finished envelope to change an answer.
export async function reopenIntake(call: StaffCall, intakeID: string): Promise<void> {
  await runStaffTransaction(call.deps, call.login, async (tx) => queryRows(tx, sql`select staff_reopen_intake(${intakeID})`));
}
