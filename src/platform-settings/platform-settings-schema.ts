import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, timestamp } from 'drizzle-orm/pg-core';
import { classifyTable } from '@/database/classification';

// One row. Read only by definer functions.
export const platformSettingsTable = pgTable('platform_settings', {
  id: integer('id').primaryKey().default(1),
  // Only true in local and test databases: lets the test clock move time.
  clockOverrideAllowed: boolean('clock_override_allowed').notNull().default(false),
  // Live keys resolve to no identity until plan C turns live mode on, so
  // the database refuses live mode even if a live key row exists.
  liveModeEnabled: boolean('live_mode_enabled').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check('platform_settings_single_row', sql`${t.id} = 1`)]);

export const platformSettingsClassified = classifyTable(platformSettingsTable, {
  id: { classification: 'internal' },
  clockOverrideAllowed: { classification: 'internal' },
  liveModeEnabled: { classification: 'internal' },
  updatedAt: { classification: 'internal' },
});
