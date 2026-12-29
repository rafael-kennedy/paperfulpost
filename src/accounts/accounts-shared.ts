// Values both the API and the database agree on. Every caller-data row
// carries an account and a mode; the RLS policies compare both.
import { z } from 'zod';

export const MODES = ['test', 'live'] as const;
export type Mode = (typeof MODES)[number];

// API key prefixes. Live keys come from the dashboard, past the go-live gate.
export const API_KEY_PREFIXES = { test: 'pfp_test_', live: 'pfp_live_' } as const;

// Embedding origins: an origin goes into a frame-ancestors header,
// so anything beyond scheme, host and port could inject a directive. Plain
// http is allowed only for localhost in test mode. Returns the origin as a
// browser serializes it (lower case, no default port), so it equals the
// origin a postMessage carries, or null when refused. A port is 1 to 65535
// with no leading zero. The table checks hold the same rule again.
const ORIGIN_SHAPE = /^(https?):\/\/([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?$/u;
const DEFAULT_PORTS = { http: 80, https: 443 } as const;
const MAX_PORT = 65535;

function isValidHost(host: string): boolean {
  return !host.startsWith('.') && !host.endsWith('.') && !host.includes('..');
}

// The port as stored: none for the scheme's default, null when out of range.
function normalizePort(scheme: 'http' | 'https', port: string | undefined): string | null {
  if (port === undefined || Number(port) === DEFAULT_PORTS[scheme]) return '';
  return Number(port) > MAX_PORT ? null : `:${port}`;
}

function isAllowedScheme(scheme: 'http' | 'https', host: string, mode: Mode): boolean {
  return scheme === 'https' || (mode === 'test' && host === 'localhost');
}

export function parseEmbedOrigin(raw: string, mode: Mode): string | null {
  const match = ORIGIN_SHAPE.exec(raw.toLowerCase());
  const scheme = match?.[1];
  const host = match?.[2] ?? '';
  if ((scheme !== 'http' && scheme !== 'https') || !isValidHost(host) || !isAllowedScheme(scheme, host, mode)) return null;
  const port = normalizePort(scheme, match?.[3]);
  return port === null ? null : `${scheme}://${host}${port}`;
}

// The support contact shown on the signer page: mailto: or https:
// only, so it can never be a javascript: or data: link. Null when refused.
const SUPPORT_CONTACT_SHAPE = /^(mailto:|https:\/\/)[^\s<>"\p{Cc}]+$/u;
const MAX_SUPPORT_CONTACT_LENGTH = 320;

export function parseSupportContact(raw: string): string | null {
  if (raw.length > MAX_SUPPORT_CONTACT_LENGTH || !SUPPORT_CONTACT_SHAPE.test(raw)) return null;
  return raw;
}

// An API key as the dashboard API answers it; key is the raw key, only in
// the create answer.
export const apiKeyViewSchema = z.object({
  id: z.string(), livemode: z.boolean(), name: z.string(), hint: z.string(), created: z.string(), revoked: z.string().nullable(), key: z.string().nullable(),
});
export type APIKeyView = z.infer<typeof apiKeyViewSchema>;

// A key an agent asked for, waiting for a signed-in person to approve it.
export const KEY_APPROVAL_PATH = '/keys/approve';
export const KEY_APPROVAL_MINUTES = 30;
// The link's signed value (createSignedValue).
export const KEY_APPROVAL_SHAPE = /^[A-Za-z0-9_-]{1,2000}\.[A-Za-z0-9_-]{43}$/u;
export const keyApprovalViewSchema = z.object({ name: z.string(), hint: z.string() });

export function buildKeyApprovalPath(approval: string): string {
  return `${KEY_APPROVAL_PATH}#approval=${approval}`;
}

// The business profile as the dashboard API answers it.
export const accountProfileViewSchema = z.object({
  name: z.string(), website: z.string().nullable(), support_contact: z.string().nullable(), use_case: z.string().nullable(),
});
export type AccountProfileView = z.infer<typeof accountProfileViewSchema>;

export const embedOriginListSchema = z.object({ data: z.array(z.string()) });

// The balance.low threshold; null is off.
export const MAX_LOW_BALANCE_CENTS = 100_000_000;
export const lowBalanceViewSchema = z.object({ low_balance_cents: z.number().int().nullable() });
