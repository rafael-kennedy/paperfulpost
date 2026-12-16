import type { platformSettingsTable } from '@/platform-settings/platform-settings-schema';
import type { Rng } from '@/seed/create-rng';
import { daysAfterSeed } from '@/seed/seed-instant';

export type PlatformSettingsRow = typeof platformSettingsTable.$inferInsert;

// The single settings row as every plan A database holds it: live mode off
// and the real clock. Tests override clockOverrideAllowed to move time.
export function generatePlatformSettings(overrides: Partial<PlatformSettingsRow>, rng: Rng): PlatformSettingsRow {
  return {
    id: 1,
    clockOverrideAllowed: false,
    liveModeEnabled: false,
    updatedAt: daysAfterSeed(-rng.integer(0, 100)),
    ...overrides,
  };
}
