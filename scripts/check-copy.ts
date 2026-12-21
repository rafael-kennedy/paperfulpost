// Copy check (conventions rule 32; plan 0002, unit 3): every COPY_ key a
// source file names has a draft, and every draft is used. Approval records
// wait for a copy store (see src/copy/copy-shared.ts).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

function listFiles(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

const draftsSchema = z.object({ en: z.record(z.string(), z.string()) });
const drafted = new Set(Object.keys(draftsSchema.parse(JSON.parse(readFileSync('src/copy/copy-drafts.json', 'utf8'))).en));
const used = new Set<string>();
for (const file of listFiles('src').filter((path) => /\.tsx?$/u.test(path))) {
  for (const [key] of readFileSync(file, 'utf8').matchAll(/\bCOPY_[A-Z0-9_]+\b/gu)) used.add(key);
}

const failures = [
  ...[...used].filter((key) => !drafted.has(key)).sort().map((key) => `${key} is used but has no draft in src/copy/copy-drafts.json`),
  ...[...drafted].filter((key) => !used.has(key)).sort().map((key) => `${key} has a draft that no code uses; remove it`),
];
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`check-copy: ${used.size} keys used, all drafted.`);
