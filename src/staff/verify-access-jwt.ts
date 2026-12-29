// Who is on the staff host. Cloudflare Access sits in front of it and
// sends its signed login (an RS256 JWT) in Cf-Access-Jwt-Assertion; this
// file checks that JWT again, so a route Access failed to cover still
// fails closed. It is the only maker of a VerifiedStaffLogin and the only
// writer of pfp.staff_subject, the setting from which the database
// derives the acting staff member (app_current_staff_id).
//
// Locally (APP_ENV local) a DEV_STAFF_EMAIL stands in for the JWT
// (readDevStaffLogin); read-staff-deps.ts refuses it anywhere else.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '@/clock/clock-contract';
import { DAY, MINUTE } from '@/clock/clock-contract';
import { decodeBase64URL } from '@/crypto/crypto-contract';
import type { AppTransaction } from '@/database/database-contract';
import { createAppError } from '@/errors/app-error';
import type { StaffJWTRefusal } from '@/logging/logging-contract';

declare const verified: unique symbol;
// A login whose JWT passed every check (or the local dev stand-in). The
// brand has no value at run time; it makes this file the only maker.
export type VerifiedStaffLogin = {
  // The Access subject: a stable ID for the person in Access.
  readonly subject: string;
  // The identity provider's verified email, used only to bind a granted
  // staff row at the first sign-in.
  readonly email: string;
  // The JWT's iat, in seconds: one value per Access login.
  readonly issuedAt: number;
  readonly [verified]: true;
};

export type AccessJWTCheck = { readonly ok: true; readonly login: VerifiedStaffLogin } | { readonly ok: false; readonly reason: StaffJWTRefusal };

// The Access application this Worker sits behind.
export type AccessSettings = {
  // The application's AUD tag (ACCESS_AUD).
  readonly audience: string;
  // https://<team>.cloudflareaccess.com (ACCESS_TEAM_ORIGIN): the issuer,
  // and where the signing keys are published.
  readonly teamOrigin: string;
};

// The team's public signing keys by kid.
export type AccessKeyStore = { readonly findKey: (teamOrigin: string, kid: string) => Promise<CryptoKey | null> };

const KEYS_TTL_MS = 10 * MINUTE;
const UNKNOWN_KID_REFETCH_MS = MINUTE;
// Leeway for nbf only: the edge that issued the JWT and this isolate may
// disagree on the time by a few seconds.
const NOT_BEFORE_LEEWAY_MS = MINUTE;

const RSA_PARAMS = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

const certsSchema = z.object({
  keys: z.array(z.object({ kid: z.string().min(1), kty: z.literal('RSA'), n: z.string().min(1), e: z.string().min(1) }).loose()),
});

const headerSchema = z.object({ alg: z.string(), kid: z.string().min(1) });

const claimsSchema = z.object({
  aud: z.union([z.string(), z.array(z.string())]),
  iss: z.string(),
  exp: z.number(),
  nbf: z.number().optional(),
  iat: z.number().int().nonnegative(),
  sub: z.string().min(1).max(200),
  email: z.string().min(3).max(320).regex(/^[^@\s]+@[^@\s]+$/u),
});

type KeySet = { readonly teamOrigin: string; readonly fetchedAt: number; readonly keys: ReadonlyMap<string, CryptoKey> };

async function importKeySet(fetcher: (request: Request) => Promise<Response>, teamOrigin: string, fetchedAt: number): Promise<KeySet> {
  const response = await fetcher(new Request(`${teamOrigin}/cdn-cgi/access/certs`));
  if (!response.ok) throw createAppError('ERR_INTERNAL');
  const parsed = certsSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw createAppError('ERR_INTERNAL');
  const keys = new Map<string, CryptoKey>();
  for (const jwk of parsed.data.keys) {
    keys.set(jwk.kid, await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, RSA_PARAMS, false, ['verify']));
  }
  return { teamOrigin, fetchedAt, keys };
}

// The keys, kept per isolate for 10 minutes, and fetched again early only
// for a kid the cached set lacks, at most once a minute (a rotation shows
// up at once, a stream of made-up kids costs one fetch a minute). The
// cache lives in this closure; the Worker makes one store per isolate.
export function createAccessKeyStore(options: { readonly fetcher: (request: Request) => Promise<Response>; readonly clock: Clock }): AccessKeyStore {
  let cached: KeySet | null = null;
  let lastFetchAt = Number.NEGATIVE_INFINITY;
  const refresh = async (teamOrigin: string, now: number): Promise<KeySet> => {
    lastFetchAt = now;
    cached = await importKeySet(options.fetcher, teamOrigin, now);
    return cached;
  };
  return {
    findKey: async (teamOrigin, kid) => {
      const now = options.clock.now().getTime();
      const current = cached?.teamOrigin === teamOrigin && now - cached.fetchedAt < KEYS_TTL_MS ? cached : await refresh(teamOrigin, now);
      const key = current.keys.get(kid);
      if (key !== undefined) return key;
      if (now - lastFetchAt < UNKNOWN_KID_REFETCH_MS) return null;
      return (await refresh(teamOrigin, now)).keys.get(kid) ?? null;
    },
  };
}

function decodeJSONPart(part: string): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64URL(part)));
  } catch {
    return null;
  }
}

function decodeSignature(part: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/u.test(part)) return null;
  try {
    return decodeBase64URL(part);
  } catch {
    return null;
  }
}

function makeLogin(subject: string, email: string, issuedAt: number): VerifiedStaffLogin {
  const login: Omit<VerifiedStaffLogin, typeof verified> = { subject, email, issuedAt };
  return login as VerifiedStaffLogin;
}

function checkClaims(claims: z.infer<typeof claimsSchema>, settings: AccessSettings, now: Date): StaffJWTRefusal | null {
  const audiences = typeof claims.aud === 'string' ? [claims.aud] : claims.aud;
  if (!audiences.includes(settings.audience)) return 'audience';
  if (claims.iss !== settings.teamOrigin) return 'issuer';
  if (claims.exp * 1000 <= now.getTime()) return 'expired';
  if (claims.nbf !== undefined && claims.nbf * 1000 > now.getTime() + NOT_BEFORE_LEEWAY_MS) return 'not_yet_valid';
  return null;
}

type SplitJWT = { readonly header: z.infer<typeof headerSchema>; readonly claims: unknown; readonly signed: Uint8Array<ArrayBuffer>; readonly signature: Uint8Array };

function splitJWT(token: string): SplitJWT | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart = '', claimsPart = '', signaturePart = ''] = parts;
  const header = headerSchema.safeParse(decodeJSONPart(headerPart));
  const signature = decodeSignature(signaturePart);
  if (!header.success || signature === null) return null;
  return { header: header.data, claims: decodeJSONPart(claimsPart), signed: new TextEncoder().encode(`${headerPart}.${claimsPart}`), signature };
}

// The checks, in order: shape, algorithm (RS256 only, so neither "none"
// nor an HMAC over the public key passes), a key the team publishes, the
// signature, and only then the claims it signed.
export async function verifyAccessJWT(
  token: string | undefined,
  access: { readonly settings: AccessSettings; readonly keys: AccessKeyStore },
  now: Date,
): Promise<AccessJWTCheck> {
  if (token === undefined || token === '') return { ok: false, reason: 'missing' };
  const jwt = splitJWT(token);
  if (jwt === null) return { ok: false, reason: 'malformed' };
  if (jwt.header.alg !== 'RS256') return { ok: false, reason: 'algorithm' };
  const key = await access.keys.findKey(access.settings.teamOrigin, jwt.header.kid);
  if (key === null) return { ok: false, reason: 'unknown_key' };
  if (!(await crypto.subtle.verify(RSA_PARAMS, key, new Uint8Array(jwt.signature), jwt.signed))) return { ok: false, reason: 'signature' };
  const claims = claimsSchema.safeParse(jwt.claims);
  if (!claims.success) return { ok: false, reason: 'claims' };
  const refusal = checkClaims(claims.data, access.settings, now);
  if (refusal !== null) return { ok: false, reason: refusal };
  return { ok: true, login: makeLogin(claims.data.sub, claims.data.email, claims.data.iat) };
}

// The local stand-in: the configured email as both subject and login,
// with one login a day, so the local audit log reads like production's.
export function readDevStaffLogin(email: string, now: Date): VerifiedStaffLogin {
  return makeLogin(`local-dev:${email}`, email, Math.floor(now.getTime() / DAY) * (DAY / 1000));
}

// Run first in every staff transaction: the database derives the staff
// member from this subject, and only for the staff role.
export async function setStaffSubject(tx: AppTransaction, login: VerifiedStaffLogin): Promise<void> {
  await tx.execute(sql`select set_config('pfp.staff_subject', ${login.subject}, true)`);
}
