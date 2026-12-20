// Shows that a change touched comments only. For every file that differs
// between a git revision and the working tree (or a second revision), the
// code must be identical once comments are set aside: the TypeScript
// parser's tokens for TypeScript and JavaScript, the text without
// comments for SQL, the parsed value for JSON with comments. Files in
// other languages are listed for a person to read.
//   node scripts/compare-code-tokens.mjs <base> [<head>]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const [base, head] = process.argv.slice(2);
if (base === undefined) throw new TypeError('usage: compare-code-tokens.mjs <base> [<head>]');

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function readAt(revision, path) {
  try {
    return revision === undefined ? readFileSync(path, 'utf8') : git('show', `${revision}:${path}`);
  } catch {
    return null;
  }
}

// Every token of the parsed file, in order, without the comments and
// white space between them.
function scanTokens(text, path) {
  const kind = /\.(tsx|jsx)$/u.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const tokens = [];
  const visit = (node) => {
    const children = node.getChildren(source);
    if (children.length === 0) tokens.push(`${String(node.kind)}:${node.getText(source).replace(/\s+/gu, node.kind === ts.SyntaxKind.JsxText ? '' : ' ')}`);
    else children.forEach(visit);
  };
  visit(source);
  return tokens.join('\n');
}

function stripSQLComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/--[^\n]*/gu, '').replace(/\s+/gu, ' ').trim();
}

function parseJSONC(text) {
  return JSON.stringify(ts.parseConfigFileTextToJson('file.jsonc', text).config);
}

function reduce(path, text) {
  if (/\.(ts|tsx|mts|mjs|cjs|js)$/u.test(path)) return scanTokens(text, path);
  if (path.endsWith('.sql')) return stripSQLComments(text);
  if (/\.jsonc?$/u.test(path)) return parseJSONC(text);
  return null;
}

const changed = git('diff', '--name-only', ...(head === undefined ? [base] : [base, head])).split('\n').filter((path) => path !== '');
const different = [];
const unread = [];
for (const path of changed) {
  const before = readAt(base, path);
  const after = readAt(head, path);
  if (before === null || after === null) {
    different.push(`${path} (added or removed)`);
    continue;
  }
  const reducedBefore = reduce(path, before);
  if (reducedBefore === null) unread.push(path);
  else if (reducedBefore !== reduce(path, after)) different.push(path);
}
if (unread.length > 0) console.log(`Not compared, read these diffs by eye:\n${unread.join('\n')}`);
if (different.length > 0) {
  console.error(`Code differs, not only comments:\n${different.join('\n')}`);
  process.exit(1);
}
console.log(`compare-code-tokens: ${String(changed.length - unread.length)} files differ in comments only.`);
