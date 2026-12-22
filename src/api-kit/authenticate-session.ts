// Dashboard auth by session: the session cookie's token is hashed with
// SESSION_PEPPER, and the database resolves the HMAC, with the mode the
// dashboard path asks for, to a session, its account user and account
// through the identity functions. Every use pushes the session's idle
// expiry out. Nothing the request says about itself is trusted but the
// mode, which the database grants only if the session may use it.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { MODES, type Mode } from '@/accounts/accounts-shared';
import { createAppError } from '@/errors/app-error';
import { queryRows, runInTransaction } from '@/database/database-contract';
import { computeSessionHMAC } from '@/http/http-contract';
import type { APIDeps } from '@/api-kit/api-context';

// The authenticated session: its row ID and token HMAC, its account user,
// and the account and mode the database derived. Branded as
// AuthenticatedKey is, so only authenticateSession makes one.
declare const authenticated: unique symbol;
export type AuthenticatedSession = {
  readonly kind: 'session'; readonly sessionID: string; readonly sessionHMAC: string; readonly accountUserID: string;
  readonly accountID: string; readonly mode: Mode;
  readonly [authenticated]: true;
};

const identitySchema = z.object({ session_id: z.string(), account_user_id: z.string(), account_id: z.string(), mode: z.enum(MODES) });

type SessionDeps = Pick<APIDeps, 'database' | 'clock' | 'secrets'>;

async function resolveSession(deps: SessionDeps, session: { readonly tokenHMAC: string; readonly mode: Mode }) {
  return runInTransaction(deps.database, { role: 'pfp_app', apiKeyHMAC: null, session, clockOverride: deps.clock.override() }, async (tx) => {
    const rows = await queryRows(tx, sql`select app_current_session_id() as session_id, app_current_account_user_id() as account_user_id,
      app_current_account_id() as account_id, app_current_mode() as mode`);
    const parsed = identitySchema.safeParse(rows[0]);
    if (parsed.success) await tx.execute(sql`select session_touch()`);
    return parsed.success ? parsed.data : null;
  });
}

// A session that resolves in test mode but not live is signed in while
// live mode is off, and gets that answer rather than a sign in prompt.
export async function authenticateSession(deps: SessionDeps, request: { readonly token: string | null; readonly mode: Mode }): Promise<AuthenticatedSession> {
  if (request.token === null) throw createAppError('ERR_NOT_SIGNED_IN');
  const tokenHMAC = await computeSessionHMAC(deps.secrets.sessionPepper, request.token);
  const identity = await resolveSession(deps, { tokenHMAC, mode: request.mode });
  if (identity === null) {
    const testOnly = request.mode === 'live' && (await resolveSession(deps, { tokenHMAC, mode: 'test' })) !== null;
    throw createAppError(testOnly ? 'ERR_LIVE_MODE_UNAVAILABLE' : 'ERR_NOT_SIGNED_IN');
  }
  const session: Omit<AuthenticatedSession, typeof authenticated> = {
    kind: 'session', sessionID: identity.session_id, sessionHMAC: tokenHMAC, accountUserID: identity.account_user_id,
    accountID: identity.account_id, mode: identity.mode,
  };
  return session as AuthenticatedSession;
}
