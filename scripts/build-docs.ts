// pnpm docs:build: builds the docs site into dist/docs/, inside the API
// Worker's assets, which serve it under /docs; so it runs after pnpm build,
// whose vite build empties dist/. Reference pages
// are rendered from openapi.json and errors.md from docs/api/errors.md
// (both into docs-site/, gitignored), vitepress builds the HTML, then every
// page gets a .md twin and llms.txt lists them.
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { build } from 'vitepress';
import { renderReferencePages } from './render-reference-docs.ts';

const SITE = 'docs-site';
const OUT = 'dist/docs';
// vitepress's base: the path the site is served under.
const BASE = '/docs/';
const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)([^>]*)>([\s\S]*?)<\/script>/gu;

// errors.md keeps the anchors check-codes.mjs holds to the registry; the
// public page drops the sections of codes only the staff console answers,
// and the link to the API design file becomes a link inside the site.
function renderErrorsPage(source: string): string {
  const sections = source.split(/(?=^<a id=)/mu).filter((section) => !section.includes('Staff console only;'));
  return sections.join('').replace('(../plans/0001-paperfulpost/api.md#errors)', '(/guides/conventions#errors)');
}

async function writeSitePage(path: string, text: string): Promise<void> {
  await mkdir(dirname(join(SITE, path)), { recursive: true });
  await writeFile(join(SITE, path), text);
}

function firstHeading(markdown: string): string {
  return /^# (.+)$/mu.exec(markdown)?.[1] ?? 'Untitled';
}

// The site is served with script-src 'self', which runs no inline script,
// so each one vitepress writes into a page becomes a file of its own.
async function externalizeInlineScripts(): Promise<void> {
  const names = await readdir(OUT, { recursive: true });
  for (const name of names.filter((one) => one.endsWith('.html'))) {
    const html = await readFile(join(OUT, name), 'utf8');
    const scripts = new Map<string, string>();
    const rewritten = html.replace(INLINE_SCRIPT, (_tag, attributes: string, code: string) => {
      const file = `assets/inline.${createHash('sha256').update(code).digest('hex').slice(0, 16)}.js`;
      scripts.set(file, code);
      return `<script${attributes} src="${BASE}${file}"></script>`;
    });
    for (const [file, code] of scripts) await writeFile(join(OUT, file), code);
    await writeFile(join(OUT, name), rewritten);
  }
}

const pages = renderReferencePages(await readFile('openapi.json', 'utf8'));
for (const page of pages) await writeSitePage(page.path, page.markdown);
await writeSitePage('errors.md', renderErrorsPage(await readFile('docs/api/errors.md', 'utf8')));

await build(SITE);
await externalizeInlineScripts();

const sources = ['index.md', 'quickstart.md', 'errors.md', 'guides/conventions.md', 'guides/webhooks.md', 'guides/verify-receipt.md', 'guides/sdks.md', 'guides/cli.md', 'guides/mcp.md', ...pages.map((page) => page.path)];
const lines = ['# paperfulpost', '', '> Developer reference for the paperfulpost API. Every page has a markdown twin at the same path with .md added.', ''];
for (const source of sources) {
  const markdown = await readFile(join(SITE, source), 'utf8');
  await mkdir(dirname(join(OUT, source)), { recursive: true });
  await cp(join(SITE, source), join(OUT, source));
  lines.push(`- [${firstHeading(markdown)}](/docs/${source})`);
}
await writeFile(join(OUT, 'llms.txt'), `${lines.join('\n')}\n`);
console.log(`Built ${OUT}/ with ${String(sources.length)} pages.`);
