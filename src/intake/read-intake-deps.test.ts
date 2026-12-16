// verify-20, V20-7 and V20-6: the intake-dev Worker runs only where
// APP_ENV is local or test (unset fails closed), and only for a local
// http origin of its own. Every other binding and secret is present, so
// each refusal below is the one the case names.
import { describe, expect, it } from 'vitest';
import { readIntakeDeps } from '@/intake/read-intake-deps';

const fetcher = { fetch: async () => new Response(null) };

function makeEnv(overrides: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const env: Record<string, unknown> = {
    APP_ENV: 'local',
    INTAKE_ORIGIN: 'http://localhost:8788',
    PAGE_CODE_PEPPER: `test-page-code-pepper-${'0'.repeat(16)}`,
    DB_INTAKE_DEV: { connectionString: 'postgres://pfp_intake_dev_login:local@localhost:5432/paperfulpost' },
    ASSETS: fetcher,
    VAULT: fetcher,
    PDF: fetcher,
    DOCUMENTS: { get: async () => null, put: async () => undefined, delete: async () => undefined, list: async () => ({ objects: [] }) },
    WEBHOOK_QUEUE: { sendBatch: async () => undefined },
    OUTBOX_STATE: { get: async () => null, put: async () => undefined },
    ...overrides,
  };
  return Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined));
}

// The deps' origin, or the code it refused with. The pool it opens
// connects lazily and is closed at once.
async function readOrigin(overrides: Readonly<Record<string, unknown>>): Promise<string> {
  const closers: (() => Promise<void>)[] = [];
  try {
    return readIntakeDeps(makeEnv(overrides), async () => [], (close) => closers.push(close)).origin;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    await Promise.all(closers.map(async (close) => close()));
  }
}

describe('intake-dev Worker deps', () => {
  it('runs with APP_ENV local or test and a local origin', async () => {
    expect([await readOrigin({}), await readOrigin({ APP_ENV: 'test' })]).toEqual(['http://localhost:8788', 'http://localhost:8788']);
  });

  it.each([
    ['APP_ENV production', { APP_ENV: 'production' }],
    ['APP_ENV unset', { APP_ENV: undefined }],
    ['no origin', { INTAKE_ORIGIN: undefined }],
    ['a public origin', { INTAKE_ORIGIN: 'https://intake.paperfulpost.com' }],
  ])('refuses with %s', async (_name, overrides) => {
    expect(await readOrigin(overrides)).toMatch(/ERR_CONFIG_INVALID/u);
  });
});
