// Values both the API and the database agree on. Every caller-data row
// carries an account and a mode; the RLS policies compare both.
export const MODES = ['test', 'live'] as const;
export type Mode = (typeof MODES)[number];

// API key prefixes (plan 0006, Keys). Live keys cannot be created until plan C.
export const API_KEY_PREFIXES = { test: 'pfp_test_', live: 'pfp_live_' } as const;

// Embedding origins (R1-8): an origin goes into a frame-ancestors header,
// so anything beyond scheme, host and port could inject a directive. Plain
// http is allowed only for localhost in test mode. Returns the normalized
// origin, or null when refused. The table checks hold the same rule again.
const ORIGIN_SHAPE = /^(https?):\/\/([a-z0-9.-]+)(:[0-9]{1,5})?$/u;

export function parseEmbedOrigin(raw: string, mode: Mode): string | null {
  const match = ORIGIN_SHAPE.exec(raw.toLowerCase());
  if (match === null) return null;
  const [, scheme, host] = match;
  if (host === undefined || host.startsWith('.') || host.endsWith('.') || host.includes('..')) return null;
  if (scheme === 'http' && (mode !== 'test' || host !== 'localhost')) return null;
  return match[0];
}

// The support contact shown on the signer page (R2-12): mailto: or https:
// only, so it can never be a javascript: or data: link. Null when refused.
const SUPPORT_CONTACT_SHAPE = /^(mailto:|https:\/\/)[^\s<>"\p{Cc}]+$/u;
export const MAX_SUPPORT_CONTACT_LENGTH = 320;

export function parseSupportContact(raw: string): string | null {
  if (raw.length > MAX_SUPPORT_CONTACT_LENGTH || !SUPPORT_CONTACT_SHAPE.test(raw)) return null;
  return raw;
}
