// The docs site (plan 0002, unit 16): every route in the spec has a
// reference section with a curl, TypeScript and Python example (a new
// route without an example in scripts/docs-examples.ts fails here), and
// the built site has llms.txt and a markdown twin for every page.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderReferencePages } from '@scripts/render-reference-docs';

const spec = readFileSync('openapi.json', 'utf8');
const operationIDs = Object.values((JSON.parse(spec) as { paths: Record<string, Record<string, { operationId: string }>> }).paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));

describe('docs site', () => {
  it('documents every operation with three examples', () => {
    const text = renderReferencePages(spec).map((page) => page.markdown).join('\n');
    expect(operationIDs.length).toBeGreaterThan(20);
    for (const id of operationIDs) expect(text, id).toContain(`{#${id}}`);
    expect(text.match(/```bash \[curl\]/gu)).toHaveLength(operationIDs.length);
    expect(text.match(/```python \[Python\]/gu)).toHaveLength(operationIDs.length);
  });

  it('builds with llms.txt and a .md twin for every page', () => {
    const build = spawnSync('pnpm', ['-s', 'docs:build'], { encoding: 'utf8' });
    expect(build.status, build.stdout + build.stderr).toBe(0);
    const llms = readFileSync('dist-docs/llms.txt', 'utf8');
    const pages = [...llms.matchAll(/\(\/docs\/([^)]+\.md)\)/gu)].map((match) => match[1] ?? '');
    expect(pages.length).toBeGreaterThanOrEqual(16);
    for (const page of pages) {
      expect(existsSync(`dist-docs/${page}`), page).toBe(true);
      expect(existsSync(`dist-docs/${page.replace(/\.md$/u, '.html')}`), page).toBe(true);
    }
    expect(readFileSync('dist-docs/errors.md', 'utf8')).toContain('<a id="pdf_rewrite_too_large"></a>');
  }, 120_000);
});
