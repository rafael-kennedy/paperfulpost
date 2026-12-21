// A comment carries what the code cannot say for itself
// (docs/architecture/conventions.md, rule 24). A plan, unit or review ID
// tells a maintainer nothing without the plan archive open, and git blame
// already leads from any line to its commit and that commit's plan. This
// check fails on such an ID anywhere in source: comments, lint messages
// and test names alike. Lines are joined first, so a reference wrapped
// over two comment lines is still found.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['src', 'workers', 'scripts', 'e2e', 'packages', 'containers', '.github', '.githooks'];
const ROOT_FILES = ['.dependency-cruiser.cjs', '.dependency-cruiser.runtime.cjs', 'eslint.config.mjs', 'knip.json', 'cspell.json', '.gitignore',
  'vite.config.ts', 'vite.intake.config.ts', 'vitest.config.ts', 'vitest.concurrency.config.ts', 'playwright.config.ts', 'drizzle.config.ts', 'docs-site/.vitepress/config.mts'];
const SKIP_DIRECTORIES = new Set(['node_modules', '.wrangler', 'dist', 'generated', '_generated', 'target', '.venv', '__pycache__', '.pytest_cache', '.ruff_cache']);
const SKIP_FILES = new Set(['scripts/check-comment-ids.mjs', 'pnpm-lock.yaml', 'uv.lock', 'Cargo.lock']);
const TEXT = /\.(ts|tsx|mts|mjs|cjs|js|sql|json|jsonc|css|html|py|rs|toml|yml|yaml|sh)$|(^|\/)(Dockerfile|\.gitignore|commit-msg|pre-commit)$/u;

const PATTERNS = [
  /\bplan [A-C]?\d+[a-z]?\b/giu,
  /\b[Pp]lan [A-C]\b/gu,
  /\bunit \d+[a-z]?\b/giu,
  /\bR\d+-\d+\b/gu,
  /\bV\d+-\d+\b/gu,
  /\b(?:asr|verify)-\d+\b/giu,
  /\bdecision [A-Z]?\d+\b/giu,
  /\([^()]*\b[AD]\d{1,2}\)/gu,
  /\bDeviations\b/gu,
  /\bRevision:/gu,
];

function listFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    if (SKIP_DIRECTORIES.has(name)) return [];
    const path = join(directory, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

// The file as one line of prose: each line without its indent and comment
// leader, joined by a space, with the source line of every piece kept.
function joinLines(text) {
  const pieces = [];
  let joined = '';
  text.split('\n').forEach((line, index) => {
    const piece = line.replace(/^\s*(?:\/\/+|--+|#+|\/?\*+)?\s*/u, '');
    pieces.push({ start: joined.length, line: index + 1 });
    joined += `${piece} `;
  });
  return { joined, lineAt: (offset) => pieces.findLast((piece) => piece.start <= offset)?.line ?? 1 };
}

const failures = [];
const files = [...ROOTS.flatMap(listFiles), ...ROOT_FILES].filter((path) => TEXT.test(path) && !SKIP_FILES.has(path));
for (const file of files) {
  const { joined, lineAt } = joinLines(readFileSync(file, 'utf8'));
  for (const pattern of PATTERNS) {
    for (const match of joined.matchAll(pattern)) failures.push(`${file}:${String(lineAt(match.index))}: ${match[0]}`);
  }
}
if (failures.length > 0) {
  console.error(`Plan or review IDs found. Say the reason in words instead; git blame leads to the plan (conventions.md, Enforcement, rule 24):\n${failures.sort().join('\n')}`);
  process.exit(1);
}
console.log('check-comment-ids: none found.');
