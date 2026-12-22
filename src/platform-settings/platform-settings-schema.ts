import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, timestamp } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';

// One row. Read only by definer functions.
export const platformSettingsTable = pgTable('platform_settings', {
  id: integer('id').primaryKey().default(1),
  // Only true in local and test databases: lets the test clock move time.
  clockOverrideAllowed: boolean('clock_override_allowed').notNull().default(false),
  // Live keys resolve to no identity while live mode is off, so
  // the database refuses live mode even if a live key row exists.
  liveModeEnabled: boolean('live_mode_enabled').notNull().default(false),
  // Spend caps, read by spend_counter_take. Months and days are UTC.
  lettersMonthlyGlobal: integer('letters_monthly_global').notNull().default(450),
  lettersMonthlyAccount: integer('letters_monthly_account').notNull().default(100),
  lettersAlertAt: integer('letters_alert_at').notNull().default(400),
  verificationsMonthlyGlobal: integer('verifications_monthly_global').notNull().default(1000),
  verificationsMonthlyAccount: integer('verifications_monthly_account').notNull().default(120),
  authEmailsDailyGlobal: integer('auth_emails_daily_global').notNull().default(1000),
  signerEmailsDailyGlobal: integer('signer_emails_daily_global').notNull().default(1000),
  signerEmailsMonthlyAccountLive: integer('signer_emails_monthly_account_live').notNull().default(500),
  signerEmailsMonthlyAccountTest: integer('signer_emails_monthly_account_test').notNull().default(20),
  topUpMinimumCents: integer('top_up_minimum_cents').notNull().default(2500),
  topUpMaximumCents: integer('top_up_maximum_cents').notNull().default(200000),
  // A refund to card on close keeps Stripe's fee, pending Rafael's decision
  // with counsel; false refunds in full.
  refundFeeDeducted: boolean('refund_fee_deducted').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check('platform_settings_single_row', sql`${t.id} = 1`),
  check('platform_settings_caps', sql`least(${t.lettersMonthlyGlobal}, ${t.lettersMonthlyAccount}, ${t.lettersAlertAt}, ${t.verificationsMonthlyGlobal},
    ${t.verificationsMonthlyAccount}, ${t.authEmailsDailyGlobal}, ${t.signerEmailsDailyGlobal}, ${t.signerEmailsMonthlyAccountLive},
    ${t.signerEmailsMonthlyAccountTest}) >= 0`),
  check('platform_settings_top_up_range', sql`${t.topUpMinimumCents} > 0 and ${t.topUpMinimumCents} <= ${t.topUpMaximumCents}`),
]);

export const platformSettingsClassified = classifyTable(platformSettingsTable, {
  id: { classification: 'internal' },
  clockOverrideAllowed: { classification: 'internal' },
  liveModeEnabled: { classification: 'internal' },
  lettersMonthlyGlobal: { classification: 'internal' },
  lettersMonthlyAccount: { classification: 'internal' },
  lettersAlertAt: { classification: 'internal' },
  verificationsMonthlyGlobal: { classification: 'internal' },
  verificationsMonthlyAccount: { classification: 'internal' },
  authEmailsDailyGlobal: { classification: 'internal' },
  signerEmailsDailyGlobal: { classification: 'internal' },
  signerEmailsMonthlyAccountLive: { classification: 'internal' },
  signerEmailsMonthlyAccountTest: { classification: 'internal' },
  topUpMinimumCents: { classification: 'internal' },
  topUpMaximumCents: { classification: 'internal' },
  refundFeeDeducted: { classification: 'internal' },
  updatedAt: { classification: 'internal' },
});
