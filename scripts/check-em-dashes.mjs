// AGENTS.md rule 11: no em-dashes in prose, including drafted product copy.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SKIP = new Set(['node_modules', '.git', 'dist', 'tmp', '.wrangler', 'drizzle', '.venv', '.vitepress', 'dist-docs']);

function listFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(directory, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

const failures = [];
for (const file of listFiles('.').filter((path) => path.endsWith('.md') || path.endsWith('copy-drafts.json'))) {
  readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
    if (line.includes('—')) failures.push(`${file}:${index + 1}`);
  });
}
if (failures.length > 0) {
  console.error(`Em-dashes found (AGENTS.md rule 11); rewrite the sentence:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('check-em-dashes: none found.');
