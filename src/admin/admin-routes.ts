// The admin's JSON routes on the staff host. Every role and claim check is
// in the staff_* functions; these parse the body and answer.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  ADMIN_API_PATH, cancelBodySchema, clearSubjectBodySchema, createTestAccountBodySchema, grantRoleBodySchema, legalHoldBodySchema,
  revokeRoleBodySchema, suspendBodySchema, unmatchedSearchBodySchema, unsuspendBodySchema,
} from '@/admin/admin-shared';
import { createTestAccount, readRefundsOwed, suspendAccount, unsuspendAccount } from '@/admin/manage-accounts';
import { cancelRequestAsStaff, setLegalHold } from '@/admin/manage-requests';
import { clearStaffSubject, grantStaffRole, listStaffMembers, revokeStaffRole } from '@/admin/manage-staff';
import { claimUnmatched, listUnmatched, reopenUnmatched, searchUnmatched } from '@/admin/search-unmatched';
import { createAppError } from '@/errors/app-error';
import type { StaffCall, StaffHonoEnv } from '@/staff/staff-contract';

type StaffContext = Context<StaffHonoEnv>;

const INTAKE_ID = /^itk_[A-Za-z0-9]{1,64}$/u;
const REQUEST_ID = /^sr_[A-Za-z0-9]{1,64}$/u;
const emptyBodySchema = z.object({}).strict();

function readCall(c: StaffContext): StaffCall {
  return { deps: c.var.deps, login: c.var.login };
}

function readParam(c: StaffContext, name: string, pattern: RegExp): string {
  const value = c.req.param(name) ?? '';
  if (!pattern.test(value)) throw createAppError('ERR_NOT_FOUND');
  return value;
}

async function readJSONBody<T>(c: StaffContext, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  return parsed.data;
}

function addStaffRoutes(app: Hono<StaffHonoEnv>): void {
  app.get(`${ADMIN_API_PATH}/staff`, async (c) => c.json({ data: await listStaffMembers(readCall(c)) }));
  app.post(`${ADMIN_API_PATH}/staff/grant`, async (c) => {
    const body = await readJSONBody(c, grantRoleBodySchema);
    return c.json(await grantStaffRole(readCall(c), { email: body.email, role: body.role }));
  });
  app.post(`${ADMIN_API_PATH}/staff/revoke`, async (c) => {
    const body = await readJSONBody(c, revokeRoleBodySchema);
    return c.json({ revoked: await revokeStaffRole(readCall(c), { staffID: body.staff_id, role: body.role }) });
  });
  app.post(`${ADMIN_API_PATH}/staff/clear_subject`, async (c) => {
    const body = await readJSONBody(c, clearSubjectBodySchema);
    return c.json({ cleared: await clearStaffSubject(readCall(c), body.staff_id) });
  });
}

function addAccountRoutes(app: Hono<StaffHonoEnv>): void {
  app.post(`${ADMIN_API_PATH}/accounts/suspend`, async (c) => {
    const body = await readJSONBody(c, suspendBodySchema);
    return c.json({ changed: await suspendAccount(readCall(c), { accountID: body.account_id, reasonCode: body.reason_code }) });
  });
  app.post(`${ADMIN_API_PATH}/accounts/unsuspend`, async (c) => {
    const body = await readJSONBody(c, unsuspendBodySchema);
    return c.json({ changed: await unsuspendAccount(readCall(c), body.account_id) });
  });
  app.get(`${ADMIN_API_PATH}/refunds_owed`, async (c) => c.json({ data: await readRefundsOwed(readCall(c)) }));
  // The raw test key is in this answer only.
  app.post(`${ADMIN_API_PATH}/test_accounts`, async (c) => {
    const body = await readJSONBody(c, createTestAccountBodySchema);
    const created = await createTestAccount(readCall(c), body.name);
    return c.json({ account_id: created.accountID, api_key_id: created.keyID, api_key: created.rawKey }, 201);
  });
}

function addRequestRoutes(app: Hono<StaffHonoEnv>): void {
  app.post(`${ADMIN_API_PATH}/requests/:requestID/cancel`, async (c) => {
    const body = await readJSONBody(c, cancelBodySchema);
    await cancelRequestAsStaff(readCall(c), { requestID: readParam(c, 'requestID', REQUEST_ID), statusDetail: body.status_detail });
    return c.json({ canceled: true });
  });
  app.post(`${ADMIN_API_PATH}/requests/:requestID/legal_hold`, async (c) => {
    const body = await readJSONBody(c, legalHoldBodySchema);
    return c.json({ changed: await setLegalHold(readCall(c), { requestID: readParam(c, 'requestID', REQUEST_ID), hold: body.hold }) });
  });
}

function addUnmatchedRoutes(app: Hono<StaffHonoEnv>): void {
  const unmatched = `${ADMIN_API_PATH}/unmatched`;
  app.get(unmatched, async (c) => c.json({ data: await listUnmatched(readCall(c)) }));
  app.post(`${unmatched}/:id/claim`, async (c) => {
    await readJSONBody(c, emptyBodySchema);
    await claimUnmatched(readCall(c), readParam(c, 'id', INTAKE_ID));
    return c.json({ claimed: true });
  });
  // A POST, so the signer name is never in a URL or a log line.
  app.post(`${unmatched}/:id/search`, async (c) => {
    const body = await readJSONBody(c, unmatchedSearchBodySchema);
    return c.json(await searchUnmatched(readCall(c), { intakeID: readParam(c, 'id', INTAKE_ID), signerName: body.signer_name, pageCount: body.page_count }));
  });
  app.post(`${unmatched}/:id/reopen`, async (c) => {
    await readJSONBody(c, emptyBodySchema);
    await reopenUnmatched(readCall(c), readParam(c, 'id', INTAKE_ID));
    return c.json({ reopened: true });
  });
}

export function createAdminRoutes() {
  const app = new Hono<StaffHonoEnv>();
  addStaffRoutes(app);
  addAccountRoutes(app);
  addRequestRoutes(app);
  addUnmatchedRoutes(app);
  return app;
}
