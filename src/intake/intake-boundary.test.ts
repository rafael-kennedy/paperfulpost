// Plan 0002, unit 5p (R4-1): the dev intake's database role and login are
// named only by the dev intake itself, the SQL files that create the role,
// give it a local login and its row policies, the role type in
// database-contract.ts, the function grant list, the intake-dev Worker's
// config and tests. Alarms on any other code, SQL, config, script or CI
// file gaining a way to connect as the intake (with the dependency-cruiser
// rule dev-intake-never-deployed for imports). Every file git sees is
// read, tracked or not, but docs (verify-20, V20-7).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../', import.meta.url).pathname;

const ALLOWED = [
  /^src\/intake\//u,
  /^src\/database\/(create-roles|create-local-roles|base-policies)\.sql$/u,
  /^src\/database\/database-contract\.ts$/u,
  /^src\/database\/function-grants\.json$/u,
  /^workers\/intake-dev\/wrangler\.jsonc$/u,
  /\.test\.ts$/u,
];

function listRepoFiles(): string[] {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' });
  return listed.split('\0').filter((path) => path !== '' && !path.startsWith('docs/'));
}

describe('dev intake boundary', () => {
  it('names pfp_intake_dev only in the dev intake, its SQL, the role type, its config and tests', () => {
    const naming = listRepoFiles().filter((path) => {
      try {
        return readFileSync(join(ROOT, path), 'utf8').includes('pfp_intake_dev');
      } catch {
        // Listed but deleted in the working tree.
        return false;
      }
    });
    expect(naming.length).toBeGreaterThan(3);
    expect(naming.filter((path) => !ALLOWED.some((pattern) => pattern.test(path)))).toEqual([]);
  });
});
