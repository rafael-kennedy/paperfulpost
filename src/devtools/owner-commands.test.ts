// The owner-credential commands run against production only from the
// owner's own machine. Breaks when pnpm admin --production or pnpm
// staff:grant --production would go on to read its credential in CI or an
// agent session.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const COMMANDS = [
  ['scripts/admin.ts', 'key:revoke', 'key_synthetic', '--production'],
  ['scripts/staff-grant.ts', 'someone@example.com', 'admin', '--production'],
] as const;

describe('owner-credential commands with --production', () => {
  it.each(['CI', 'GITHUB_ACTIONS', 'CLAUDECODE'])('stop before reading a credential when %s is set', (marker) => {
    for (const [script, ...args] of COMMANDS) {
      const env: Record<string, string> = { PATH: process.env['PATH'] ?? '', [marker]: '1', PFP_ADMIN_URL: 'postgres://unreachable.invalid/db', NEON_OWNER_URL: 'postgres://unreachable.invalid/db' };
      const run = spawnSync(process.execPath, ['--import', './scripts/register-alias.mjs', script, ...args], { env, encoding: 'utf8', timeout: 30_000 });
      expect([run.status, run.stderr.trim()], script).toEqual([1, expect.stringContaining(`runs only on the owner's own machine (${marker} is set here)`)]);
    }
  });
});
