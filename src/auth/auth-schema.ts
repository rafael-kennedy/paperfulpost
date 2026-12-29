import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';
import { accountsTable } from '@/accounts/accounts-schema';

const timestamps = { withTimezone: true } as const;

// The one person who signs in to an account's dashboard. The row is
// written when sign up completes, so the email is verified from the
// start and no unverified row ever holds a password. Credentials are
// readable only through the auth Worker's definer functions.
export const accountUsersTable = pgTable('account_users', {
  id: text('id').primaryKey(),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  email: text('email').notNull(),
  emailVerifiedAt: timestamp('email_verified_at', timestamps).notNull(),
  passwordHash: text('password_hash').notNull(),
  // Sealed by the vault under ACCOUNT_SECRET_KEK.
  mfaSecretSealed: text('mfa_secret_sealed'),
  mfaKeyVersion: integer('mfa_key_version'),
  mfaEnabledAt: timestamp('mfa_enabled_at', timestamps),
  // The last TOTP step accepted, so a code cannot be replayed.
  mfaLastStep: bigint('mfa_last_step', { mode: 'number' }),
  recoveryCodeHMACs: text('recovery_code_hmacs').array().notNull().default(sql`'{}'::text[]`),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('account_users_account_unique').on(t.accountID),
  uniqueIndex('account_users_email_unique').on(t.email),
  check('account_users_id_prefix', sql`${t.id} like 'usr\\_%'`),
  check('account_users_email_lower', sql`${t.email} = lower(${t.email}) and ${t.email} like '%_@_%'`),
  check('account_users_mfa', sql`${t.mfaEnabledAt} is null or (${t.mfaSecretSealed} is not null and ${t.mfaKeyVersion} is not null)`),
]);

export const accountUsersClassified = classifyTable(accountUsersTable, {
  id: { classification: 'internal' },
  accountID: { classification: 'internal' },
  email: { classification: 'confidential' },
  emailVerifiedAt: { classification: 'internal' },
  passwordHash: { classification: 'restricted' },
  mfaSecretSealed: { classification: 'restricted' },
  mfaKeyVersion: { classification: 'internal' },
  mfaEnabledAt: { classification: 'internal' },
  mfaLastStep: { classification: 'restricted' },
  recoveryCodeHMACs: { classification: 'restricted' },
  createdAt: { classification: 'internal' },
});

// A dashboard login. The cookie's token is stored only as its HMAC under
// SESSION_PEPPER. A session is good until expires_at (7 days) and
// idle_expires_at (12 hours, pushed on use), whichever comes first.
export const accountSessionsTable = pgTable('account_sessions', {
  id: text('id').primaryKey(),
  userID: text('user_id').notNull().references(() => accountUsersTable.id, { onDelete: 'cascade' }),
  accountID: text('account_id').notNull().references(() => accountsTable.id),
  tokenHMAC: text('token_hmac').notNull(),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', timestamps).notNull(),
  idleExpiresAt: timestamp('idle_expires_at', timestamps).notNull(),
  mfaVerifiedAt: timestamp('mfa_verified_at', timestamps),
  // When the user last re-entered the password (or a TOTP code with MFA
  // on); require_step_up compares against it.
  stepUpAt: timestamp('step_up_at', timestamps),
  secondFactorFailures: integer('second_factor_failures').notNull().default(0),
  revokedAt: timestamp('revoked_at', timestamps),
}, (t) => [
  uniqueIndex('account_sessions_token_unique').on(t.tokenHMAC),
  index('account_sessions_user_idx').on(t.userID),
  check('account_sessions_id_prefix', sql`${t.id} like 'ses\\_%'`),
  check('account_sessions_failures', sql`${t.secondFactorFailures} >= 0`),
  check('account_sessions_expiry', sql`${t.idleExpiresAt} <= ${t.expiresAt} and ${t.expiresAt} > ${t.createdAt}`),
]);

export const accountSessionsClassified = classifyTable(accountSessionsTable, {
  id: { classification: 'internal' },
  userID: { classification: 'internal' },
  accountID: { classification: 'internal' },
  tokenHMAC: { classification: 'restricted' },
  createdAt: { classification: 'internal' },
  expiresAt: { classification: 'internal' },
  idleExpiresAt: { classification: 'internal' },
  mfaVerifiedAt: { classification: 'internal' },
  stepUpAt: { classification: 'internal' },
  secondFactorFailures: { classification: 'internal' },
  revokedAt: { classification: 'internal' },
});

// Single-use emailed links for a password reset or an email change. Sign
// up uses a sealed link and writes no row. The token is stored only as its
// HMAC under EMAIL_TOKEN_PEPPER; a change of email carries the new
// address sealed until the link is used.
export const authEmailTokensTable = pgTable('auth_email_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  purpose: text('purpose').notNull(),
  tokenHMAC: text('token_hmac').notNull(),
  userID: text('user_id').notNull().references(() => accountUsersTable.id, { onDelete: 'cascade' }),
  pendingEmailSealed: text('pending_email_sealed'),
  createdAt: timestamp('created_at', timestamps).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', timestamps).notNull(),
  usedAt: timestamp('used_at', timestamps),
}, (t) => [
  uniqueIndex('auth_email_tokens_token_unique').on(t.tokenHMAC),
  check('auth_email_tokens_purpose', sql`${t.purpose} in ('reset', 'change_email')`),
  check('auth_email_tokens_pending_email', sql`(${t.purpose} = 'change_email') = (${t.pendingEmailSealed} is not null)`),
]);

export const authEmailTokensClassified = classifyTable(authEmailTokensTable, {
  id: { classification: 'internal' },
  purpose: { classification: 'internal' },
  tokenHMAC: { classification: 'restricted' },
  userID: { classification: 'internal' },
  pendingEmailSealed: { classification: 'confidential' },
  createdAt: { classification: 'internal' },
  expiresAt: { classification: 'internal' },
  usedAt: { classification: 'internal' },
});
