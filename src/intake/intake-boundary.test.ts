// Plan 0002, unit 5p (R4-1): the dev intake's database role and login are
// named only by the dev intake itself, the SQL that creates and grants
// them, the role type in database-contract.ts, the intake-dev Worker's
// config and tests. Alarms on any other code or config gaining a way to
// connect as the intake (with the dependency-cruiser rule
// dev-intake-never-deployed for imports).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../', import.meta.url).pathname;

function listFiles(directory: string): string[] {
  return readdirSync(join(ROOT, directory)).flatMap((name) => {
    const path = join(directory, name);
    if (name === '.wrangler' || name === 'node_modules') return [];
    return statSync(join(ROOT, path)).isDirectory() ? listFiles(path) : [path];
  });
}

const ALLOWED = [/^src\/intake\//u, /\.sql$/u, /^src\/database\/database-contract\.ts$/u, /^src\/database\/function-grants\.json$/u, /^workers\/intake-dev\/wrangler\.jsonc$/u, /\.test\.ts$/u];

describe('dev intake boundary', () => {
  it('names pfp_intake_dev only in the dev intake, its SQL, the role type, its config and tests', () => {
    const naming = ['src', 'scripts', 'workers', 'drizzle'].flatMap(listFiles)
      .filter((path) => !path.endsWith('.dev.vars') && readFileSync(join(ROOT, path), 'utf8').includes('pfp_intake_dev'));
    expect(naming.length).toBeGreaterThan(3);
    expect(naming.filter((path) => !ALLOWED.some((pattern) => pattern.test(path)))).toEqual([]);
  });
});
