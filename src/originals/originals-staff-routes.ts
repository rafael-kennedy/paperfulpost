// The custodian's JSON routes: the file step of a claimed intake, the shred
// list, and confirmed releases. Roles, claims and legal holds are checked
// by the staff_* functions, never here.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createAppError } from '@/errors/app-error';
import { INTAKE_API_PATH } from '@/intake/intake-shared';
import { fileOriginal, readFileSheet, shredAtIntake } from '@/originals/dispose-at-intake';
import {
  fileBodySchema, mailReleaseBodySchema, ORIGINALS_API_PATH, shredAtIntakeBodySchema, shredOriginalBodySchema, shredPageBodySchema, shredUnmatchedBodySchema,
} from '@/originals/originals-shared';
import { mailRelease, readReleaseAddress, readReleaseList, readShredList, shredOriginal, shredPage, shredUnmatched } from '@/originals/work-shred-list';
import type { StaffCall, StaffHonoEnv } from '@/staff/staff-contract';

type StaffContext = Context<StaffHonoEnv>;

const INTAKE_ID = /^itk_[A-Za-z0-9]{1,64}$/u;
const REQUEST_ID = /^sr_[A-Za-z0-9]{1,64}$/u;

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

function addFileStepRoutes(app: Hono<StaffHonoEnv>): void {
  const intake = `${INTAKE_API_PATH}/intakes/:id`;
  app.get(`${intake}/file_sheet`, async (c) => c.json({ data: await readFileSheet(readCall(c), readParam(c, 'id', INTAKE_ID)) }));
  app.post(`${intake}/file`, async (c) => {
    const body = await readJSONBody(c, fileBodySchema);
    const done = await fileOriginal(readCall(c), readParam(c, 'id', INTAKE_ID), { requestID: body.request_id, sleeve: body.sleeve });
    return c.json({ intake_state: done.intakeState });
  });
  app.post(`${intake}/shred`, async (c) => {
    const body = await readJSONBody(c, shredAtIntakeBodySchema);
    const done = await shredAtIntake(readCall(c), readParam(c, 'id', INTAKE_ID), { requestID: body.request_id, witnessID: body.witness_id });
    return c.json({ intake_state: done.intakeState });
  });
}

function addShredListRoutes(app: Hono<StaffHonoEnv>): void {
  app.get(`${ORIGINALS_API_PATH}/shred_list`, async (c) => c.json({ data: await readShredList(readCall(c)) }));
  app.post(`${ORIGINALS_API_PATH}/shred`, async (c) => {
    const body = await readJSONBody(c, shredOriginalBodySchema);
    await shredOriginal(readCall(c), { requestID: body.request_id, witnessID: body.witness_id });
    return c.json({ shredded: true });
  });
  app.post(`${ORIGINALS_API_PATH}/shred_page`, async (c) => {
    const body = await readJSONBody(c, shredPageBodySchema);
    await shredPage(readCall(c), { intakeID: body.intake_id, scanPage: body.scan_page, witnessID: body.witness_id });
    return c.json({ shredded: true });
  });
  app.post(`${ORIGINALS_API_PATH}/shred_unmatched`, async (c) => {
    const body = await readJSONBody(c, shredUnmatchedBodySchema);
    await shredUnmatched(readCall(c), { intakeID: body.intake_id, witnessID: body.witness_id });
    return c.json({ shredded: true });
  });
}

function addReleaseRoutes(app: Hono<StaffHonoEnv>): void {
  app.get(`${ORIGINALS_API_PATH}/releases`, async (c) => c.json({ data: await readReleaseList(readCall(c)) }));
  // A POST, so the address is never in a URL or a cached GET.
  app.post(`${ORIGINALS_API_PATH}/releases/:requestID/address`, async (c) => {
    await readJSONBody(c, z.object({}));
    return c.json({ address: await readReleaseAddress(readCall(c), readParam(c, 'requestID', REQUEST_ID)) });
  });
  app.post(`${ORIGINALS_API_PATH}/releases/mail`, async (c) => {
    const body = await readJSONBody(c, mailReleaseBodySchema);
    await mailRelease(readCall(c), { requestID: body.request_id, trackingNumber: body.tracking_number });
    return c.json({ mailed: true });
  });
}

export function createOriginalsStaffRoutes() {
  const app = new Hono<StaffHonoEnv>();
  addFileStepRoutes(app);
  addShredListRoutes(app);
  addReleaseRoutes(app);
  return app;
}
