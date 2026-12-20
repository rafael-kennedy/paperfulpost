// The signer page and its calls (plan 0006, The signer page; plan 0002,
// unit 3), on the API Worker at the app origin. Nothing here needs an API
// key: the signer's token is the credential, and it reaches the database
// only as its HMAC, through signer_resolve as pfp_public (R2-2).
//
// - GET /signer/{link ID}: the page, built by Vite from src/signer. The
//   link ID is random, issued and rotated with the tokens (verify-13,
//   V13-3), so a request ID finds nothing here. Its frame-ancestors are the
//   request's mode's stored origins while its links are live, else 'none'.
//   The token is in the fragment, which the browser never sends.
// - POST /signer/session: the page posts the token and its path's link ID
//   once, top level only; the answer sets a 30-minute cookie holding both
//   HMACs and the issue time, signed with SIGNER_SESSION_KEY (R2-3).
// - GET /signer/data and POST /signer/download: by cookie, or in a frame
//   (where third-party cookies are blocked) by the token in an
//   Authorization header and the link ID in Paperful-Signer-Link, never a
//   query string (R1-22). Every call resolves both HMACs again, and they
//   must name the same request, so a revoked link stops on its next call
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
import type { APIContext, APIDeps, APIHonoEnv } from '@/api-kit/api-context';
import { checkCSRF } from '@/http/http-contract';
import { SIGNER_LINK_HEADER, SIGNER_LINK_ID_PATTERN, signerSessionBodySchema, type SignerData } from '@/signer/signer-shared';

const SIGNER_COOKIE = 'pfp_signer';
const SESSION_SECONDS = 30 * 60;
// A clock a little ahead on another isolate must not void a fresh cookie.
const CLOCK_SKEW_MS = 60_000;

const signerRowSchema = z.object({
  request_id: z.string(),
  mode: z.enum(MODES),
  page_count: z.number().int(),
  support_contact: z.string().nullable(),
  embed_origins: z.array(z.string()),
  account_name: z.string(),
  stamped_object_key: z.string().nullable(),
  link_generation: z.string(),
});
type SignerRow = z.infer<typeof signerRowSchema>;

// The signer routes run as pfp_public on their own connection, and never
// reach an account's tables.
type SignerDeps = Pick<APIDeps, 'publicDatabase' | 'clock' | 'secrets'>;

async function runPublic<T>(deps: SignerDeps, work: Parameters<typeof runInTransaction<T>>[2]): Promise<T> {
  return runInTransaction(deps.publicDatabase, { role: 'pfp_public', apiKeyHMAC: null, clockOverride: deps.clock.override() }, work);
}

// The HMACs of a signer token and of its page's link ID.
type SignerKeys = { readonly tokenHMAC: string; readonly linkHMAC: string };

async function hashSignerKeys(deps: SignerDeps, token: string, linkID: string): Promise<SignerKeys> {
  return { tokenHMAC: await computeHMAC(deps.secrets.signerLinkPepper, token), linkHMAC: await computeHMAC(deps.secrets.signerLinkPepper, linkID) };
}

async function resolveSigner(deps: SignerDeps, keys: SignerKeys): Promise<SignerRow | null> {
  const rows = await runPublic(deps, async (tx) => queryRows(tx, sql`
    select request_id, mode, page_count, support_contact, embed_origins, account_name, stamped_object_key, link_generation
    from signer_resolve(${keys.tokenHMAC}, ${keys.linkHMAC})`));
  return rows.length === 1 ? signerRowSchema.parse(rows[0]) : null;
}

const sessionSchema = z.object({ h: z.string().min(1), l: z.string().min(1), t: z.number().int() });

async function createSessionValue(deps: SignerDeps, keys: SignerKeys): Promise<string> {
  return createSignedValue(deps.secrets.signerSessionKey, { h: keys.tokenHMAC, l: keys.linkHMAC, t: deps.clock.now().getTime() });
}

// The HMACs a session cookie holds, or null when it is forged, unreadable
// or older than 30 minutes.
async function readSessionValue(deps: SignerDeps, value: string): Promise<SignerKeys | null> {
  const session = await readSignedValue(deps.secrets.signerSessionKey, value, (raw) => sessionSchema.safeParse(raw).data ?? null);
  if (session === null) return null;
  const age = deps.clock.now().getTime() - session.t;
  return age < SESSION_SECONDS * 1000 && age > -CLOCK_SKEW_MS ? { tokenHMAC: session.h, linkHMAC: session.l } : null;
}

const BEARER = /^Bearer ([A-Za-z0-9_-]{20,128})$/u;

// The signer keys of an embedded page's Authorization and link headers,
// else of the session cookie.
async function readSignerKeys(c: APIContext): Promise<SignerKeys | null> {
  const deps = c.var.deps;
  const bearer = BEARER.exec(c.req.header('authorization') ?? '')?.[1];
  if (bearer !== undefined) {
    const linkID = c.req.header(SIGNER_LINK_HEADER) ?? '';
    return SIGNER_LINK_ID_PATTERN.test(linkID) ? hashSignerKeys(deps, bearer, linkID) : null;
  }
  const cookie = getCookie(c, SIGNER_COOKIE);
  return cookie === undefined ? null : readSessionValue(deps, cookie);
}

async function readSigner(c: APIContext): Promise<SignerRow> {
  const keys = await readSignerKeys(c);
  const signer = keys === null ? null : await resolveSigner(c.var.deps, keys);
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

async function readFrameOrigins(deps: SignerDeps, linkID: string): Promise<string[]> {
  const linkHMAC = await computeHMAC(deps.secrets.signerLinkPepper, linkID);
  const rows = await runPublic(deps, async (tx) => queryRows(tx, sql`select signer_frame_origins(${linkHMAC}) as origins`));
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
    const keys = await hashSignerKeys(deps, body.data.token, body.data.link);
    if ((await resolveSigner(deps, keys)) === null) {
      deleteCookie(c, SIGNER_COOKIE, { path: '/signer', secure: true });
      throw createAppError('ERR_NOT_FOUND');
    }
    setCookie(c, SIGNER_COOKIE, await createSessionValue(deps, keys), { path: '/signer', httpOnly: true, secure: true, sameSite: 'Strict', maxAge: SESSION_SECONDS });
    return c.body(null, 204);
  });

  app.get('/signer/data', async (c) => c.json(serializeSignerData(await readSigner(c))));

  app.post('/signer/download', async (c) => {
    const deps = c.var.deps;
    checkCSRF(c.req.raw, deps.origins.app);
    const signer = await readSigner(c);
    if (signer.stamped_object_key === null) throw createAppError('ERR_NOT_FOUND');
    const path = await createDownloadPath(deps.secrets.filesLinkSigningKey, {
      requestID: signer.request_id, objectKey: signer.stamped_object_key, generation: signer.link_generation,
      expiresAt: deps.clock.now().getTime() + DOWNLOAD_LINK_MS,
    });
    return c.json({ url: `${deps.origins.files}${path}` });
  });

  app.get('/signer/:linkID', async (c) => {
    const deps = c.var.deps;
    const linkID = c.req.param('linkID');
    if (!SIGNER_LINK_ID_PATTERN.test(linkID)) throw createAppError('ERR_ROUTE_NOT_FOUND');
    c.set('frameAncestors', await readFrameOrigins(deps, linkID));
    // The download is fetched from the files origin (verify-13, V13-6).
    c.set('connectSources', [deps.origins.files]);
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
