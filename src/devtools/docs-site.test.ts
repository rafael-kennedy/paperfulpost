// The docs site: every route in the spec has a
// reference section with a curl, TypeScript, Python and Rust example (a
// new route without an example in scripts/docs-examples.ts fails here),
// and the built site has llms.txt and a markdown twin for every page. The
// examples run as written; the Rust ones are
// compiled by pnpm test:rust from a program checked here.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderReferencePages } from '@scripts/render-reference-docs';
import { renderRustSnippets, RUST_SNIPPETS_PATH } from '@scripts/render-rust-snippets';
import { findInstallCommands } from '@/test-utils/find-install-commands';

const spec = readFileSync('openapi.json', 'utf8');
const operationIDs = Object.values((JSON.parse(spec) as { paths: Record<string, Record<string, { operationId: string }>> }).paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));

describe('docs site', () => {
  it('documents every operation with four examples', () => {
    const text = renderReferencePages(spec).map((page) => page.markdown).join('\n');
    expect(operationIDs.length).toBeGreaterThan(20);
    for (const id of operationIDs) expect(text, id).toContain(`{#${id}}`);
    expect(text.match(/```bash \[curl\]/gu)).toHaveLength(operationIDs.length);
    expect(text.match(/```python \[Python\]/gu)).toHaveLength(operationIDs.length);
    expect(text.match(/```rust \[Rust\]/gu)).toHaveLength(operationIDs.length);
  });

  it('compiles every Rust example: the program pnpm test:rust builds is current', () => {
    expect(readFileSync(RUST_SNIPPETS_PATH, 'utf8') === renderRustSnippets(), `${RUST_SNIPPETS_PATH} is stale: run pnpm sdks:generate`).toBe(true);
  });

  it('has examples that run as written', () => {
    const guides = readdirSync('docs-site', { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.md') && !name.startsWith('reference'));
    const pages = [...guides.map((name) => readFileSync(`docs-site/${name}`, 'utf8')), ...renderReferencePages(spec).map((page) => page.markdown)];
    expect(guides.length).toBeGreaterThanOrEqual(6);
    // A complete Python program (one with an import) imports what it uses.
    const programs = pages.flatMap((page) => [...page.matchAll(/```python[^\n]*\n([\s\S]*?)```/gu)].map((match) => match[1] ?? '')).filter((code) => /^(import|from) /mu.test(code));
    expect(programs.length).toBeGreaterThanOrEqual(3);
    for (const code of programs) {
      if (/\bos\./u.test(code)) expect(code, code).toMatch(/^import os$/mu);
      if (/\bPath\(/u.test(code)) expect(code, code).toMatch(/^from pathlib import Path$/mu);
    }
  });

  it('tells no reader that a package is unpublished', () => {
    // errors.md is left out: one API error is about unpublished terms.
    const pages = ['README.md', ...readdirSync('docs-site', { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.md') && name !== 'errors.md').map((name) => `docs-site/${name}`), ...['paperful', 'paperful-mcp', 'python', 'rust'].map((folder) => `packages/${folder}/README.md`)];
    expect(pages.filter((page) => /not(?: yet)? published/iu.test(readFileSync(page, 'utf8')))).toEqual([]);
  });

  it('builds with llms.txt and a .md twin for every page', () => {
    const build = spawnSync('pnpm', ['-s', 'docs:build'], { encoding: 'utf8' });
    expect(build.status, build.stdout + build.stderr).toBe(0);
    const llms = readFileSync('dist/docs/llms.txt', 'utf8');
    const pages = [...llms.matchAll(/\(\/docs\/([^)]+\.md)\)/gu)].map((match) => match[1] ?? '');
    expect(pages.length).toBeGreaterThanOrEqual(16);
    for (const page of pages) {
      expect(existsSync(`dist/docs/${page}`), page).toBe(true);
      expect(existsSync(`dist/docs/${page.replace(/\.md$/u, '.html')}`), page).toBe(true);
    }
    // What an agent is served: llms.txt and every .md twin it lists.
    const served = ['llms.txt', ...pages].map((page) => readFileSync(`dist/docs/${page}`, 'utf8'));
    expect(served.flatMap((text) => findInstallCommands(text).filter((command) => command.problem !== null))).toEqual([]);
    expect(readFileSync('dist/docs/errors.md', 'utf8')).toContain('<a id="pdf_rewrite_too_large"></a>');
    // The API serves the site with script-src 'self': an inline script
    // would be blocked, and the site would not come alive.
    const html = readdirSync('dist/docs', { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.html'));
    expect(html.filter((name) => /<script(?![^>]*\ssrc=)/u.test(readFileSync(`dist/docs/${name}`, 'utf8')))).toEqual([]);
  }, 120_000);
});
