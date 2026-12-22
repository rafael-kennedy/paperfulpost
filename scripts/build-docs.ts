// pnpm docs:build: builds the docs site into dist-docs/. Reference pages
// are rendered from openapi.json and errors.md from docs/api/errors.md
// (both into docs-site/, gitignored), vitepress builds the HTML, then every
// page gets a .md twin and llms.txt lists them.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { build } from 'vitepress';
import { renderReferencePages } from './render-reference-docs.ts';

const SITE = 'docs-site';
const OUT = 'dist-docs';

// errors.md keeps the anchors check-codes.mjs holds to the registry; the
// link to the API design file becomes a link inside the site.
function renderErrorsPage(source: string): string {
  return source.replace('(../plans/0001-paperfulpost/api.md#errors)', '(/guides/conventions#errors)');
}

async function writeSitePage(path: string, text: string): Promise<void> {
  await mkdir(dirname(join(SITE, path)), { recursive: true });
  await writeFile(join(SITE, path), text);
}

function firstHeading(markdown: string): string {
  return /^# (.+)$/mu.exec(markdown)?.[1] ?? 'Untitled';
}

const pages = renderReferencePages(await readFile('openapi.json', 'utf8'));
for (const page of pages) await writeSitePage(page.path, page.markdown);
await writeSitePage('errors.md', renderErrorsPage(await readFile('docs/api/errors.md', 'utf8')));

await build(SITE);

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
