// Key auth by HMAC lookup: the key arrives as a bearer
// token or the basic auth user name, is hashed with API_KEY_PEPPER, and the
// database resolves the HMAC to a key row, its account and its mode through
// the identity functions. Nothing the request says about itself is trusted.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES } from '@/accounts/accounts-shared';
import { computeHMAC, decodeBase64 } from '@/crypto/crypto-contract';
import { createAppError } from '@/errors/app-error';
import { queryRows, runInTransaction } from '@/database/database-contract';
import type { Mode } from '@/accounts/accounts-shared';
import type { APIDeps } from '@/api-kit/api-context';

// The authenticated key: its row ID and HMAC, and the account and mode the
// database derived from that HMAC. The brand has no value at run time; it
// makes authenticateAPIKey, below, the only place such a key is made, so
// no operation can be handed an account that was typed in by mistake.
declare const authenticated: unique symbol;
export type AuthenticatedKey = {
  readonly kind: 'key'; readonly keyID: string; readonly keyHMAC: string; readonly accountID: string; readonly mode: Mode;
  readonly [authenticated]: true;
};

const KEY_PATTERN = /^pfp_(test|live)_[A-Za-z0-9_-]{16,128}$/u;

function decodeBasicUser(credentials: string): string {
  try {
    const decoded = new TextDecoder().decode(decodeBase64(credentials));
    return decoded.split(':')[0] ?? '';
  } catch {
    throw createAppError('ERR_API_KEY_INVALID');
  }
}

// The raw key from the Authorization header.
export function readRawAPIKey(header: string | undefined): string {
  if (header === undefined || header.trim() === '') throw createAppError('ERR_API_KEY_MISSING');
  const [scheme, credentials = ''] = header.trim().split(/\s+/u);
  const lowered = scheme?.toLowerCase();
  if (lowered === 'bearer') return credentials;
  if (lowered === 'basic') return decodeBasicUser(credentials);
  throw createAppError('ERR_API_KEY_INVALID');
}

const identitySchema = z.object({ key_id: z.string(), account_id: z.string(), mode: z.enum(MODES) });
const liveModeSchema = z.object({ live_mode_enabled: z.boolean() });

// A live key resolves only while live mode is on; until then it gets that
// answer rather than invalid_api_key. Whether a live key may start new
// live work is the database's go-live gate, at insert.
export async function authenticateAPIKey(deps: Pick<APIDeps, 'database' | 'clock' | 'secrets'>, rawKey: string): Promise<AuthenticatedKey> {
  const match = KEY_PATTERN.exec(rawKey);
  if (match === null) throw createAppError('ERR_API_KEY_INVALID');
  const keyHMAC = await computeHMAC(deps.secrets.apiKeyPepper, rawKey);
  const rows = await runInTransaction(deps.database, { role: 'pfp_app', apiKeyHMAC: keyHMAC, clockOverride: deps.clock.override() }, async (tx) =>
    queryRows(tx, sql`select app_current_api_key_id() as key_id, app_current_account_id() as account_id, app_current_mode() as mode,
      app_live_mode_enabled() as live_mode_enabled`));
  const parsed = identitySchema.safeParse(rows[0]);
  if (!parsed.success) {
    const liveModeOff = match[1] === 'live' && liveModeSchema.safeParse(rows[0]).data?.live_mode_enabled === false;
    throw createAppError(liveModeOff ? 'ERR_LIVE_MODE_UNAVAILABLE' : 'ERR_API_KEY_INVALID');
  }
  const key: Omit<AuthenticatedKey, typeof authenticated> = { kind: 'key', keyID: parsed.data.key_id, keyHMAC, accountID: parsed.data.account_id, mode: parsed.data.mode };
  return key as AuthenticatedKey;
}
