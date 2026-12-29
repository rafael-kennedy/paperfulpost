// The intake's sandboxed renderer and its JSON routes, as a
// sub-app the staff app mounts behind Access and sign-in. Every step runs
// as the signed-in staff member through staff_* functions, which take
// roles and claims from the database, never from this file.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createAppError } from '@/errors/app-error';
import {
  attestBodySchema, hintBodySchema, INTAKE_API_PATH, INTAKE_RENDERER_PATH, matchBodySchema, openBodySchema, reviewBodySchema, viewBodySchema,
} from '@/intake/intake-shared';
import { finishScan, matchCrops, matchHint } from '@/intake/match-intake';
import { openIntake } from '@/intake/open-intake';
import { claimIntake, listWork, readIntake, releaseIntake, reopenIntake } from '@/intake/read-intake';
import { readCheckSheet, recordAttestation, reviewRequest } from '@/intake/review-intake';
import { viewIntakePage } from '@/intake/view-intake-page';
import type { StaffCall, StaffHonoEnv } from '@/staff/staff-contract';

type StaffContext = Context<StaffHonoEnv>;

const INTAKE_ID = /^itk_[A-Za-z0-9]{1,64}$/u;
const REQUEST_ID = /^sr_[A-Za-z0-9]{1,64}$/u;

const INLINE_SCRIPT_OPEN = '<script type="module">';

// The renderer runs the PDF parser on untrusted scans, so it is sandboxed
// by its own policy too: an opaque origin with no access to the console or
// its storage, no network at all, and only the one script its document
// carries, named by hash. The script and the wasm are inline
// (vite.renderer.config.ts) because an opaque origin sends no Access
// cookie, so a subresource would be refused in production.
async function buildRendererPolicy(html: string): Promise<string> {
  const start = html.indexOf(INLINE_SCRIPT_OPEN);
  const end = html.indexOf('</script>', start);
  if (start === -1 || end === -1) throw createAppError('ERR_INTERNAL');
  const script = new TextEncoder().encode(html.slice(start + INLINE_SCRIPT_OPEN.length, end));
  const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', script))));
  return [
    'sandbox allow-scripts', "default-src 'none'", `script-src 'sha256-${hash}' 'wasm-unsafe-eval'`, "connect-src 'none'", 'img-src blob: data:',
    "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
  ].join('; ');
}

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

// The scan step's routes: open, match and finishing the scan.
function addScanRoutes(app: Hono<StaffHonoEnv>): void {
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

// The routes of every step: the work list, claims, an admin's re-open and
// document views.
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
  app.post(`${INTAKES}/:id/reopen`, async (c) => {
    await readJSONBody(c, emptyBodySchema);
    const id = readIntakeID(c);
    await reopenIntake(readCall(c), id);
    return c.json(await readIntake(readCall(c), id));
  });
  app.post(`${INTAKES}/:id/view`, async (c) => {
    const body = await readJSONBody(c, viewBodySchema);
    return c.json({ url: await viewIntakePage(readCall(c), readIntakeID(c), { scanPage: body.scan_page, kind: body.kind }) });
  });
}

// The routes of one request's review: its sheet, the answer to its pages,
// and the look at the ink.
function addReviewRoutes(app: Hono<StaffHonoEnv>): void {
  app.get(`${INTAKES}/:id/requests/:requestID`, async (c) => c.json(await readCheckSheet(readCall(c), readIntakeID(c), readRequestID(c))));
  app.post(`${INTAKES}/:id/review`, async (c) => {
    const body = await readJSONBody(c, reviewBodySchema);
    const id = readIntakeID(c);
    await reviewRequest(readCall(c), id, body);
    return c.json(await readIntake(readCall(c), id));
  });
  app.post(`${INTAKES}/:id/attest`, async (c) => {
    const body = await readJSONBody(c, attestBodySchema);
    const id = readIntakeID(c);
    await recordAttestation(readCall(c), id, body);
    return c.json(await readIntake(readCall(c), id));
  });
}

// The renderer, with a policy of its own that the staff app puts in place
// of its default. Framing it is allowed only from the staff host.
async function serveRenderer(c: StaffContext): Promise<Response> {
  const response = await c.var.deps.assets(new Request(new URL('/intake-renderer.html', c.req.url)));
  if (!response.ok) throw createAppError('ERR_NOT_FOUND');
  const html = await response.text();
  c.set('contentSecurityPolicy', await buildRendererPolicy(html));
  c.set('frameAncestors', [c.var.deps.origin]);
  return new Response(html, { status: response.status, headers: response.headers });
}

export function createIntakeRoutes() {
  const app = new Hono<StaffHonoEnv>();
  app.get(INTAKE_RENDERER_PATH, serveRenderer);
  addScanRoutes(app);
  addStepRoutes(app);
  addReviewRoutes(app);
  return app;
}
