// The intake page, its sandboxed renderer and its JSON routes, as a
// sub-app the staff app mounts behind Access and sign-in. Every step runs
// as the signed-in staff member through staff_* functions, which take
// roles and claims from the database, never from this file.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createAppError } from '@/errors/app-error';
import { readCheckSheet, recordContentCheck, recordFieldCheck, reopenForCorrection } from '@/intake/check-intake';
import { correctCheck } from '@/intake/correct-check';
import {
  attestBodySchema, contentCheckBodySchema, correctionBodySchema, fieldCheckBodySchema, hintBodySchema, INTAKE_API_PATH, INTAKE_PAGE_PATH,
  INTAKE_RENDERER_PATH, matchBodySchema, openBodySchema, outcomeBodySchema, pickupBodySchema, reopenBodySchema, viewBodySchema,
} from '@/intake/intake-shared';
import { finishScan, matchCrops, matchHint } from '@/intake/match-intake';
import { logPickup, openIntake } from '@/intake/open-intake';
import { claimIntake, listWork, readIntake, releaseIntake, submitIntakeStep } from '@/intake/read-intake';
import { recordAttestation, recordOutcome } from '@/intake/record-outcome';
import { splitIntake } from '@/intake/split-intake';
import { viewIntakePage } from '@/intake/view-intake-page';
import type { StaffCall, StaffHonoEnv } from '@/staff/staff-contract';

type StaffContext = Context<StaffHonoEnv>;

const INTAKE_ID = /^itk_[A-Za-z0-9]{1,64}$/u;
const REQUEST_ID = /^sr_[A-Za-z0-9]{1,64}$/u;

const INTAKE_PAGE_POLICY = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'self'", "frame-src 'self'",
  "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');

// The renderer runs the PDF parser on untrusted scans, so it is sandboxed
// by its own policy too: scripts only, an opaque origin with no access to
// the page or its storage, and no network but its own assets.
const INTAKE_RENDERER_POLICY = [
  'sandbox allow-scripts', "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'", "img-src blob: data:",
  "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
].join('; ');

function readIntakeID(c: StaffContext): string {
  const id = c.req.param('id') ?? '';
  if (!INTAKE_ID.test(id)) throw createAppError('ERR_NOT_FOUND');
  return id;
}

async function readJSONBody<T>(c: StaffContext, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  return parsed.data;
}

function readRequestID(c: StaffContext): string {
  const id = c.req.param('requestID') ?? '';
  if (!REQUEST_ID.test(id)) throw createAppError('ERR_NOT_FOUND');
  return id;
}

function readCall(c: StaffContext): StaffCall {
  return { deps: c.var.deps, login: c.var.login };
}

const INTAKES = `${INTAKE_API_PATH}/intakes`;
const emptyBodySchema = z.object({});

// The receiver's routes: pickup, open, match and finishing the scan.
function addReceiverRoutes(app: Hono<StaffHonoEnv>): void {
  app.post(`${INTAKE_API_PATH}/pickups`, async (c) => c.json({ id: await logPickup(readCall(c), await readJSONBody(c, pickupBodySchema)) }, 201));
  app.post(INTAKES, async (c) => {
    const id = await openIntake(readCall(c), await readJSONBody(c, openBodySchema));
    return c.json(await readIntake(readCall(c), id), 201);
  });
  app.post(`${INTAKES}/:id/match`, async (c) => {
    const body = await readJSONBody(c, matchBodySchema);
    return c.json(await matchCrops(readCall(c), readIntakeID(c), body.crops));
  });
  app.post(`${INTAKES}/:id/hint`, async (c) => {
    const body = await readJSONBody(c, hintBodySchema);
    const id = readIntakeID(c);
    const matched = await matchHint(readCall(c), id, { scanPage: body.scan_page, hint: body.hint, requestID: body.request_id });
    return c.json({ ...(await readIntake(readCall(c), id)), matched });
  });
  app.post(`${INTAKES}/:id/finish`, async (c) => {
    await readJSONBody(c, emptyBodySchema);
    return c.json({ outcome: await finishScan(readCall(c), readIntakeID(c)) });
  });
}

// The routes of every step: the work list, claims, the split review,
// submitting a step and document views.
function addStepRoutes(app: Hono<StaffHonoEnv>): void {
  app.get(INTAKES, async (c) => c.json({ data: await listWork(readCall(c)) }));
  app.get(`${INTAKES}/:id`, async (c) => c.json(await readIntake(readCall(c), readIntakeID(c))));
  app.post(`${INTAKES}/:id/claim`, async (c) => {
    await readJSONBody(c, emptyBodySchema);
    const id = readIntakeID(c);
    await claimIntake(readCall(c), id);
    return c.json(await readIntake(readCall(c), id));
  });
  app.post(`${INTAKES}/:id/release`, async (c) => {
    await readJSONBody(c, emptyBodySchema);
    await releaseIntake(readCall(c), readIntakeID(c));
    return c.json({ released: true });
  });
  app.post(`${INTAKES}/:id/split`, async (c) => {
    await readJSONBody(c, emptyBodySchema);
    await splitIntake(readCall(c), readIntakeID(c));
    return c.json({ outcome: 'split' });
  });
  app.post(`${INTAKES}/:id/submit`, async (c) => {
    await readJSONBody(c, emptyBodySchema);
    return c.json({ step: await submitIntakeStep(readCall(c), readIntakeID(c)) });
  });
  app.post(`${INTAKES}/:id/view`, async (c) => {
    const body = await readJSONBody(c, viewBodySchema);
    return c.json({ url: await viewIntakePage(readCall(c), readIntakeID(c), { scanPage: body.scan_page, kind: body.kind }) });
  });
}

// The routes of the checks of one request: its check sheet, a content
// result per page, a result per field, the verifier's outcome, the
// attester's look, corrections, and an admin's re-open for one.
function addCheckRoutes(app: Hono<StaffHonoEnv>): void {
  app.get(`${INTAKES}/:id/requests/:requestID`, async (c) => c.json(await readCheckSheet(readCall(c), readIntakeID(c), readRequestID(c))));
  app.post(`${INTAKES}/:id/content`, async (c) => {
    const body = await readJSONBody(c, contentCheckBodySchema);
    return c.json({ seq: await recordContentCheck(readCall(c), readIntakeID(c), { requestID: body.request_id, scanPage: body.scan_page, result: body.result }) });
  });
  app.post(`${INTAKES}/:id/field`, async (c) => {
    const body = await readJSONBody(c, fieldCheckBodySchema);
    return c.json({ seq: await recordFieldCheck(readCall(c), readIntakeID(c), { requestID: body.request_id, position: body.position, result: body.result }) });
  });
  app.post(`${INTAKES}/:id/outcome`, async (c) => {
    const body = await readJSONBody(c, outcomeBodySchema);
    const id = readIntakeID(c);
    await recordOutcome(readCall(c), id, { requestID: body.request_id, outcome: body.outcome });
    return c.json(await readIntake(readCall(c), id));
  });
  app.post(`${INTAKES}/:id/attest`, async (c) => {
    const body = await readJSONBody(c, attestBodySchema);
    const id = readIntakeID(c);
    await recordAttestation(readCall(c), id, { requestID: body.request_id, checklist: body.checklist, outcome: body.outcome });
    return c.json(await readIntake(readCall(c), id));
  });
  app.post(`${INTAKES}/:id/correct`, async (c) => {
    const body = await readJSONBody(c, correctionBodySchema);
    return c.json({ seq: await correctCheck(readCall(c), readIntakeID(c), body) });
  });
  app.post(`${INTAKES}/:id/reopen`, async (c) => {
    const body = await readJSONBody(c, reopenBodySchema);
    await reopenForCorrection(readCall(c), readIntakeID(c), body.staff_id);
    return c.json({ reopened: true });
  });
}

// A page: the built asset, with a policy of its own that the staff app
// puts in place of its default. Framing it is allowed only from the staff
// host (the renderer, framed by the intake page).
async function servePage(c: StaffContext, page: { readonly path: string; readonly policy: string }): Promise<Response> {
  c.set('contentSecurityPolicy', page.policy);
  c.set('frameAncestors', [c.var.deps.origin]);
  const response = await c.var.deps.assets(new Request(new URL(page.path, c.req.url)));
  return new Response(response.body, { status: response.status, headers: response.headers });
}

export function createIntakeRoutes() {
  const app = new Hono<StaffHonoEnv>();
  app.get(INTAKE_PAGE_PATH, async (c) => servePage(c, { path: '/intake.html', policy: INTAKE_PAGE_POLICY }));
  app.get(INTAKE_RENDERER_PATH, async (c) => servePage(c, { path: '/intake-renderer.html', policy: INTAKE_RENDERER_POLICY }));
  addReceiverRoutes(app);
  addStepRoutes(app);
  addCheckRoutes(app);
  return app;
}
