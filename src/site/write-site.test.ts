// Breakage alarms for the built marketing site (plan 0003): every page has
// HTML and a Markdown twin, both indexes list it, internal links resolve,
// marketing pages carry no script but JSON-LD and no inline style (their
// CSP would block them), and a production build refuses unapproved copy.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { listCopyKeys } from '@/copy/copy-shared';
import { serializeStructuredData, writeSite, type WriteSiteResult } from '@/site/write-site';

const root = mkdtempSync(join(tmpdir(), 'pfp-site-'));
const docsDirectory = join(root, 'docs-fixture');
const outDirectory = join(root, 'out');
let result: WriteSiteResult;

function htmlOf(path: string): string {
  return readFileSync(join(outDirectory, path, 'index.html'), 'utf8');
}

beforeAll(async () => {
  mkdirSync(join(docsDirectory, 'guides'), { recursive: true });
  mkdirSync(join(docsDirectory, 'reference'), { recursive: true });
  for (const page of ['index', 'quickstart', 'guides/webhooks', 'guides/sdks', 'guides/cli', 'guides/mcp', 'reference/signature-requests']) {
    writeFileSync(join(docsDirectory, `${page}.html`), '<!doctype html>');
  }
  writeFileSync(join(docsDirectory, 'llms.txt'), '# docs');
  result = await writeSite({ outDirectory, css: 'body{}', day: '2026-12-17', docsDirectory, approvedCopyKeys: new Set(), production: false });
});

describe('writeSite', () => {
  it('writes HTML and a Markdown twin for every page, and lists each in llms.txt and the sitemap', () => {
    expect(result.pages.length).toBeGreaterThanOrEqual(12);
    const llms = readFileSync(join(outDirectory, 'llms.txt'), 'utf8');
    const sitemap = readFileSync(join(outDirectory, 'sitemap.xml'), 'utf8');
    for (const page of result.pages) {
      const html = htmlOf(page.path);
      expect(html, page.path).toMatch(/<title>[^<]+<\/title>/u);
      expect(html, page.path).toContain(`<link rel="canonical" href="https://paperfulpost.com${page.path}">`);
      const twin = page.path === '/' ? '/index.md' : `${page.path.slice(0, -1)}.md`;
      expect(existsSync(join(outDirectory, twin)), twin).toBe(true);
      expect(html).toContain(`<link rel="alternate" type="text/markdown" href="${twin}">`);
      expect(llms).toContain(`https://paperfulpost.com${twin}`);
      expect(sitemap).toContain(`<loc>https://paperfulpost.com${page.path}</loc>`);
    }
    expect(llms).toContain('https://paperfulpost.com/docs/llms.txt');
    expect(existsSync(join(outDirectory, '404.html'))).toBe(true);
  });

  it('has no broken internal link in any page or twin', () => {
    expect(result.brokenLinks).toEqual([]);
  });

  it('puts no executable script and no inline style in a marketing page', () => {
    for (const page of result.pages) {
      const html = htmlOf(page.path);
      const scripts = [...html.matchAll(/<script([^>]*)>/gu)].map((match) => match[1]);
      expect(scripts, page.path).toEqual([' type="application/ld+json"']);
      expect(html, page.path).not.toMatch(/\sstyle="/u);
    }
  });

  it('escapes < inside structured data', () => {
    expect(serializeStructuredData({ name: '</script><script>alert(1)</script>' })).not.toContain('<');
  });

  it('shows the pricing page prices and the enterprise multi-page option', () => {
    const pricing = htmlOf('/pricing/');
    for (const price of ['$0.50', '$2.00', '$5.00', '$3.00', '$1.50', '$8.00']) expect(pricing).toContain(price);
    expect(pricing).toContain('Cost-effective multi-page documents');
  });

  it('refuses a production build while any site copy key lacks approval, and writes nothing', async () => {
    const production = join(root, 'production');
    const refused = await writeSite({ outDirectory: production, css: '', day: '2026-12-17', docsDirectory, approvedCopyKeys: new Set(), production: true });
    expect(refused.refused).toBe(true);
    expect(existsSync(production)).toBe(false);
    const allApproved = new Set(listCopyKeys());
    const accepted = await writeSite({ outDirectory: production, css: '', day: '2026-12-17', docsDirectory, approvedCopyKeys: allApproved, production: true });
    expect(accepted.refused).toBe(false);
  });
});
