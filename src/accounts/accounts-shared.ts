// Values both the API and the database agree on. Every caller-data row
// carries an account and a mode; the RLS policies compare both.
export const MODES = ['test', 'live'] as const;
export type Mode = (typeof MODES)[number];

// API key prefixes (plan 0006, Keys). Live keys cannot be created until plan C.
export const API_KEY_PREFIXES = { test: 'pfp_test_', live: 'pfp_live_' } as const;
