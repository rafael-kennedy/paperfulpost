// The dev intake (plan 0002, unit 5p, R4-1): a local-only stand-in for
// plan B's staff intake. The page at /dev/intake uploads a scan, renders
// it in a sandboxed frame (R4-4) that finds each QR code and crops it, and
// sends the crops here; the server decodes each crop itself, matches it
// and, on "Accept and complete" or "Refused", completes the request
// through the shared transition. Every POST passes checkCSRF with this
// Worker's configured origin, and a request for any other host is refused. The stand-in letters of the fake mail provider are
// listed here too, and only here (R4-6).
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createAppError, toAppError } from '@/errors/app-error';
import { completeIntake, readIntakeResult } from '@/intake/complete-intake';
import type { IntakeDeps } from '@/intake/intake-context';
import {
  completeBodySchema, hintBodySchema, INTAKE_API_PATH, INTAKE_PAGE_PATH, INTAKE_RENDERER_PATH, matchBodySchema, uploadBodySchema,
} from '@/intake/intake-shared';
import { discardIntake, matchCrops, matchHint } from '@/intake/match-intake';
import { decodeUploadBase64, openIntake } from '@/intake/open-intake';
import { readIntake } from '@/intake/read-intake';
import { listLetters, readLetter } from '@/intake/read-letters';
import { checkCSRF } from '@/http/http-contract';
import { logDebugCause, logEvent } from '@/logging/logging-contract';

type IntakeHonoEnv = { Variables: { deps: IntakeDeps } };
type IntakeContext = Context<IntakeHonoEnv>;

const INTAKE_ID = /^itk_[A-Za-z0-9]{1,64}$/u;
const REQUEST_ID = /^sr_[A-Za-z0-9]{1,64}$/u;

const PAGE_POLICY = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'self'", "frame-src 'self'",
  "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'",
].join('; ');

// The renderer runs the PDF parser on untrusted scans, so it is sandboxed
// by its own policy too: scripts only, an opaque origin with no access to
// the page or its storage, and no network but its own assets.
const RENDERER_POLICY = [
  'sandbox allow-scripts', "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'", "img-src blob: data:",
  "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
].join('; ');

function readIntakeID(c: IntakeContext): string {
  const id = c.req.param('id') ?? '';
  if (!INTAKE_ID.test(id)) throw createAppError('ERR_NOT_FOUND');
  return id;
}

async function readJSONBody<T>(c: IntakeContext, schema: z.ZodType<T>): Promise<T> {
  checkCSRF(c.req.raw, c.var.deps.origin);
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw createAppError('ERR_INVALID_REQUEST');
  return parsed.data;
}

async function serveAsset(c: IntakeContext, path: string, policy: string): Promise<Response> {
  const response = await c.var.deps.assets(new Request(new URL(path, c.req.url)));
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', policy);
  headers.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, headers });
}

function pdfResponse(bytes: Uint8Array, name: string): Response {
  return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${name}"`, 'cache-control': 'no-store' } });
}

function respondToIntakeError(error: unknown, c: IntakeContext): Response {
  const appError = toAppError(error);
  if (appError.status >= 500) {
    logEvent({ level: 'error', code: appError.code, path: c.req.path });
    logDebugCause(error);
  }
  return new Response(JSON.stringify({ error: appError.code }), { status: appError.status, headers: { 'content-type': 'application/json' } });
}

function addIntakeRoutes(app: Hono<IntakeHonoEnv>): void {
  app.post(`${INTAKE_API_PATH}/intakes`, async (c) => {
    const body = await readJSONBody(c, uploadBodySchema);
    const id = await openIntake(c.var.deps, body.files.map((file) => decodeUploadBase64(file.data_base64)));
    return c.json(await readIntake(c.var.deps, id), 201);
  });
  app.get(`${INTAKE_API_PATH}/intakes/:id`, async (c) => c.json(await readIntake(c.var.deps, readIntakeID(c))));
  app.post(`${INTAKE_API_PATH}/intakes/:id/match`, async (c) => {
    const body = await readJSONBody(c, matchBodySchema);
    const id = readIntakeID(c);
    const answer = await matchCrops(c.var.deps, id, body.crops);
    if (answer.kind === 'refused') return c.json({ error: 'ERR_TRANSITION_INVALID', requests: answer.requests }, 409);
    return c.json({ ...(await readIntake(c.var.deps, id)), failed: answer.failed });
  });
  app.post(`${INTAKE_API_PATH}/intakes/:id/hint`, async (c) => {
    const body = await readJSONBody(c, hintBodySchema);
    if (body.request_id !== null && !REQUEST_ID.test(body.request_id)) throw createAppError('ERR_INVALID_REQUEST');
    const id = readIntakeID(c);
    const matched = await matchHint(c.var.deps, id, { scanPage: body.scan_page, hint: body.hint, requestID: body.request_id });
    return c.json({ ...(await readIntake(c.var.deps, id)), matched });
  });
  app.post(`${INTAKE_API_PATH}/intakes/:id/complete`, async (c) => {
    const body = await readJSONBody(c, completeBodySchema);
    const id = readIntakeID(c);
    await completeIntake(c.var.deps, id, body.outcome);
    return c.json(await readIntake(c.var.deps, id));
  });
  app.post(`${INTAKE_API_PATH}/intakes/:id/discard`, async (c) => {
    await readJSONBody(c, z.object({}));
    const id = readIntakeID(c);
    await discardIntake(c.var.deps, id);
    return c.json(await readIntake(c.var.deps, id));
  });
  app.get(`${INTAKE_API_PATH}/intakes/:id/result.pdf`, async (c) => pdfResponse(await readIntakeResult(c.var.deps, readIntakeID(c)), 'result.pdf'));
  app.get(`${INTAKE_API_PATH}/letters`, async (c) => c.json({ data: await listLetters(c.var.deps) }));
  app.get(`${INTAKE_API_PATH}/letters/:id`, async (c) => {
    const id = /^(sr_[A-Za-z0-9]{1,64})\.pdf$/u.exec(c.req.param('id'))?.[1];
    if (id === undefined) throw createAppError('ERR_NOT_FOUND');
    return pdfResponse(await readLetter(c.var.deps, id), 'letter.pdf');
  });
}

export function createIntakeDevApp(options: { readonly resolveDeps: (c: IntakeContext) => IntakeDeps }) {
  const app = new Hono<IntakeHonoEnv>();
  app.use(async (c, next) => {
    c.set('deps', options.resolveDeps(c));
    // A page on another host name that resolves here (DNS rebinding) sends
    // its own name as Host, and its Origin would agree with it; only the
    // configured origin is answered (verify-20, V20-6).
    if (new URL(c.req.url).host !== new URL(c.var.deps.origin).host) throw createAppError('ERR_CSRF_REJECTED');
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Robots-Tag', 'noindex');
  });
  app.get('/', (c) => c.redirect(INTAKE_PAGE_PATH));
  app.get(INTAKE_PAGE_PATH, async (c) => serveAsset(c, '/intake.html', PAGE_POLICY));
  app.get(INTAKE_RENDERER_PATH, async (c) => serveAsset(c, '/intake-renderer.html', RENDERER_POLICY));
  // The built scripts and the zxing wasm. The renderer's opaque origin
  // loads them as cross-origin requests, so they allow any origin; they
  // hold no data.
  app.get('/assets/*', async (c) => {
    const response = await c.var.deps.assets(c.req.raw);
    const headers = new Headers(response.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(response.body, { status: response.status, headers });
  });
  addIntakeRoutes(app);
  app.notFound(() => {
    throw createAppError('ERR_NOT_FOUND');
  });
  app.onError((error, c) => respondToIntakeError(error, c));
  return app;
}
