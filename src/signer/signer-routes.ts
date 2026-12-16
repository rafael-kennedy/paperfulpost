// The signer page and its calls (plan 0006, The signer page; plan 0002,
// unit 3), on the API Worker at the app origin. Nothing here needs an API
// key: the signer's token is the credential, and it reaches the database
// only as its HMAC, through signer_resolve as pfp_public (R2-2).
//
// - GET /signer/{request ID}: the page, built by Vite from src/signer.
//   Its frame-ancestors are the request's mode's stored origins while its
//   links are live, else 'none'. The token is in the fragment, which the
//   browser never sends.
// - POST /signer/session: the page posts the token once, top level only;
//   the answer sets a 30-minute cookie holding the token's HMAC and the
//   issue time, signed with SIGNER_SESSION_KEY (R2-3).
// - GET /signer/data and POST /signer/download: by cookie, or in a frame
//   (where third-party cookies are blocked) by the token in an
//   Authorization header, never a query string (R1-22). Every call
//   resolves the HMAC again, so a revoked link stops on its next call
//   (R3-1), cookie or not.
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { parseEmbedOrigin, parseSupportContact, MODES } from '@/accounts/accounts-shared';
import { computeHMAC, createSignedValue, readSignedValue } from '@/crypto/crypto-contract';
import { queryRows, runInTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import { createDownloadPath, DOWNLOAD_LINK_MS } from '@/files/files-contract';
import { enforceRateLimit, RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import type { APIContext, APIDeps, APIHonoEnv } from '@/server/api-context';
import { checkCSRF } from '@/server/http-security';
import { signerSessionBodySchema, type SignerData } from '@/signer/signer-shared';

export const SIGNER_COOKIE = 'pfp_signer';
const SESSION_SECONDS = 30 * 60;
// A clock a little ahead on another isolate must not void a fresh cookie.
const CLOCK_SKEW_MS = 60_000;
const REQUEST_ID_PATTERN = /^sr_[A-Za-z0-9]{1,64}$/u;

const signerRowSchema = z.object({
  request_id: z.string(),
  mode: z.enum(MODES),
  page_count: z.number().int(),
  support_contact: z.string().nullable(),
  embed_origins: z.array(z.string()),
  account_name: z.string(),
  stamped_object_key: z.string().nullable(),
});
type SignerRow = z.infer<typeof signerRowSchema>;

async function runPublic<T>(deps: APIDeps, work: Parameters<typeof runInTransaction<T>>[2]): Promise<T> {
  return runInTransaction(deps.publicDatabase, { role: 'pfp_public', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

async function resolveSigner(deps: APIDeps, tokenHMAC: string): Promise<SignerRow | null> {
  const rows = await runPublic(deps, async (tx) => queryRows(tx, sql`
    select request_id, mode, page_count, support_contact, embed_origins, account_name, stamped_object_key from signer_resolve(${tokenHMAC})`));
  return rows.length === 1 ? signerRowSchema.parse(rows[0]) : null;
}

const sessionSchema = z.object({ h: z.string().min(1), t: z.number().int() });

async function createSessionValue(deps: APIDeps, tokenHMAC: string): Promise<string> {
  return createSignedValue(deps.secrets.signerSessionKey, { h: tokenHMAC, t: deps.clock.now().getTime() });
}

// The token HMAC a session cookie holds, or null when it is forged,
// unreadable or older than 30 minutes.
async function readSessionValue(deps: APIDeps, value: string): Promise<string | null> {
  const session = await readSignedValue(deps.secrets.signerSessionKey, value, (raw) => sessionSchema.safeParse(raw).data ?? null);
  if (session === null) return null;
  const age = deps.clock.now().getTime() - session.t;
  return age < SESSION_SECONDS * 1000 && age > -CLOCK_SKEW_MS ? session.h : null;
}

const BEARER = /^Bearer ([A-Za-z0-9_-]{20,128})$/u;

// The signer this call is for: an embedded page's Authorization header,
// else the session cookie.
async function readSigner(c: APIContext): Promise<SignerRow> {
  const deps = c.var.deps;
  const bearer = BEARER.exec(c.req.header('authorization') ?? '')?.[1];
  const cookie = getCookie(c, SIGNER_COOKIE);
  let tokenHMAC: string | null = null;
  if (bearer !== undefined) tokenHMAC = await computeHMAC(deps.secrets.signerLinkPepper, bearer);
  else if (cookie !== undefined) tokenHMAC = await readSessionValue(deps, cookie);
  const signer = tokenHMAC === null ? null : await resolveSigner(deps, tokenHMAC);
  if (signer === null) throw createAppError('ERR_NOT_FOUND');
  return signer;
}

function serializeSignerData(signer: SignerRow): SignerData {
  return {
    account_name: signer.account_name,
    support_contact: signer.support_contact === null ? null : parseSupportContact(signer.support_contact),
    page_count: signer.page_count,
    test_mode: signer.mode === 'test',
    embed_origins: signer.embed_origins.filter((origin) => parseEmbedOrigin(origin, signer.mode) === origin),
  };
}

async function readFrameOrigins(deps: APIDeps, requestID: string): Promise<string[]> {
  const rows = await runPublic(deps, async (tx) => queryRows(tx, sql`select signer_frame_origins(${requestID}) as origins`));
  return z.array(z.object({ origins: z.array(z.string()) })).parse(rows)[0]?.origins ?? [];
}

export function createSignerRoutes() {
  const app = new Hono<APIHonoEnv>();
  app.use('/signer/*', async (c, next) => {
    await enforceRateLimit(c.var.deps.rateLimiter, RATE_LIMIT_RULES.RL_SIGNER_CONNECTION, c.req.header('cf-connecting-ip') ?? 'unknown');
    c.set('noReferrer', true);
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex');
  });

  app.post('/signer/session', async (c) => {
    const deps = c.var.deps;
    checkCSRF(c.req.raw, deps.origins.app);
    const body = signerSessionBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw createAppError('ERR_INVALID_REQUEST');
    const tokenHMAC = await computeHMAC(deps.secrets.signerLinkPepper, body.data.token);
    if ((await resolveSigner(deps, tokenHMAC)) === null) {
      deleteCookie(c, SIGNER_COOKIE, { path: '/signer', secure: true });
      throw createAppError('ERR_NOT_FOUND');
    }
    setCookie(c, SIGNER_COOKIE, await createSessionValue(deps, tokenHMAC), { path: '/signer', httpOnly: true, secure: true, sameSite: 'Strict', maxAge: SESSION_SECONDS });
    return c.body(null, 204);
  });

  app.get('/signer/data', async (c) => c.json(serializeSignerData(await readSigner(c))));

  app.post('/signer/download', async (c) => {
    const deps = c.var.deps;
    checkCSRF(c.req.raw, deps.origins.app);
    const signer = await readSigner(c);
    if (signer.stamped_object_key === null) throw createAppError('ERR_NOT_FOUND');
    const path = await createDownloadPath(deps.secrets.filesLinkSigningKey, {
      requestID: signer.request_id, objectKey: signer.stamped_object_key, expiresAt: deps.clock.now().getTime() + DOWNLOAD_LINK_MS,
    });
    return c.json({ url: `${deps.origins.files}${path}` });
  });

  app.get('/signer/:requestID', async (c) => {
    const deps = c.var.deps;
    const requestID = c.req.param('requestID');
    if (!REQUEST_ID_PATTERN.test(requestID)) throw createAppError('ERR_ROUTE_NOT_FOUND');
    c.set('frameAncestors', await readFrameOrigins(deps, requestID));
    const page = await deps.assets(new Request(new URL('/signer.html', c.req.url)));
    if (!page.ok) throw createAppError('ERR_INTERNAL');
    return c.body(await page.text(), 200, { 'content-type': 'text/html; charset=utf-8' });
  });

  // The page's built scripts and styles.
  app.get('/assets/*', async (c) => {
    const asset = await c.var.deps.assets(c.req.raw);
    return new Response(asset.body, asset);
  });
  return app;
}
