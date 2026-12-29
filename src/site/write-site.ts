// Writes the whole marketing site to a directory: every page as
// static HTML and a Markdown twin, llms.txt, llms-full.txt, sitemap.xml,
// robots.txt, 404.html, the brand files, fonts, styles and the built docs
// under /docs. Build-time code: it runs in Node, never in a browser.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { listCopyKeys, readCopy } from '@/copy/copy-shared';
import { NOT_FOUND_PAGE, SITE_FOOTER, SITE_NAV, listSitePages } from '@/site/list-site-pages';
import { renderSiteMarkdown } from '@/site/render-site-markdown';
import { SitePageView } from '@/site/site-page-view';
import { SITE_ORIGIN, type LegalFacts, type SitePage } from '@/site/site-shared';

export type WriteSiteOptions = {
  readonly outDirectory: string;
  // The compiled stylesheet (site-styles.css through Tailwind).
  readonly css: string;
  // ISO date the prices are shown as of: today for a real build.
  readonly day: string;
  // The built docs (dist/docs/), copied to /docs. A test passes a fixture.
  readonly docsDirectory: string;
  // Copy keys with a current approval record (conventions rule 32): the
  // build passes listApprovedCopyKeys() from src/copy/read-copy-approvals.
  readonly approvedCopyKeys: ReadonlySet<string>;
  readonly production: boolean;
  readonly legal: LegalFacts;
};

// refused: a production build with unapproved copy or a legal fact still
// unknown, which writes nothing.
export type WriteSiteResult = {
  readonly refused: boolean;
  readonly pages: readonly SitePage[];
  readonly unapprovedKeys: readonly string[];
  readonly missingFacts: readonly (keyof LegalFacts)[];
  readonly brokenLinks: readonly string[];
};

export const FONTS: readonly { readonly from: string; readonly to: string; readonly family: string; readonly weight: string; readonly style: string }[] = [
  { from: 'node_modules/@fontsource-variable/newsreader/files/newsreader-latin-wght-normal.woff2', to: 'newsreader-latin-wght-normal.woff2', family: 'Newsreader', weight: '200 800', style: 'normal' },
  { from: 'node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2', to: 'source-serif-4-latin-wght-normal.woff2', family: 'Source Serif 4', weight: '200 900', style: 'normal' },
  { from: 'node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2', to: 'source-serif-4-latin-wght-italic.woff2', family: 'Source Serif 4', weight: '200 900', style: 'italic' },
  { from: 'node_modules/@fontsource/caveat/files/caveat-latin-500-normal.woff2', to: 'caveat-latin-500-normal.woff2', family: 'Caveat', weight: '500', style: 'normal' },
  { from: 'node_modules/@fontsource/fira-mono/files/fira-mono-latin-400-normal.woff2', to: 'fira-mono-latin-400-normal.woff2', family: 'Fira Mono', weight: '400', style: 'normal' },
];

const FONT_LICENCES: readonly { readonly from: string; readonly to: string }[] = [
  { from: 'node_modules/@fontsource-variable/newsreader/LICENSE', to: 'LICENSE-newsreader.txt' },
  { from: 'node_modules/@fontsource-variable/source-serif-4/LICENSE', to: 'LICENSE-source-serif-4.txt' },
  { from: 'node_modules/@fontsource/fira-mono/LICENSE', to: 'LICENSE-fira-mono.txt' },
  { from: 'node_modules/@fontsource/caveat/LICENSE', to: 'LICENSE-caveat.txt' },
];

// '/' is index.md, '/pricing/' is pricing.md: the docs' rule, a .md added.
export function markdownPathOf(path: string): string {
  return path === '/' ? '/index.md' : `${path.replace(/\/$/u, '')}.md`;
}

function htmlFileOf(path: string): string {
  return path === '/404/' ? '404.html' : join(path, 'index.html');
}

function escapeAttribute(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// JSON inside <script>: a "<" could close the element, so it is escaped.
export function serializeStructuredData(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function titleOf(page: SitePage): string {
  const title = readCopy(page.titleKey);
  return page.path === '/' ? title : `${title} | paperfulpost`;
}

function renderDocument(page: SitePage, stylesheet: string): string {
  const markdownPath = markdownPathOf(page.path);
  const canonical = `${SITE_ORIGIN}${page.path}`;
  const description = readCopy(page.descriptionKey);
  const graph = [
    { '@type': 'Organization', name: 'paperfulpost', url: SITE_ORIGIN, logo: `${SITE_ORIGIN}/brand/paperfulpost-logo.svg` },
    ...(page.structuredData === undefined ? [] : [page.structuredData]),
  ];
  const body = renderToStaticMarkup(createElement(SitePageView, { page, nav: SITE_NAV, footer: SITE_FOOTER, markdownHref: markdownPath }));
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeAttribute(titleOf(page))}</title>`,
    `<meta name="description" content="${escapeAttribute(description)}">`,
    ...(page.path === '/404/' ? ['<meta name="robots" content="noindex">'] : [`<link rel="canonical" href="${canonical}">`]),
    `<link rel="alternate" type="text/markdown" href="${markdownPath}">`,
    '<link rel="icon" href="/favicon.ico" sizes="32x32">',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    `<link rel="stylesheet" href="${stylesheet}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="paperfulpost">',
    `<meta property="og:title" content="${escapeAttribute(titleOf(page))}">`,
    `<meta property="og:description" content="${escapeAttribute(description)}">`,
    `<meta property="og:url" content="${canonical}">`,
    `<meta property="og:image" content="${SITE_ORIGIN}/brand/paperfulpost-logo@2x.png">`,
    '<meta name="twitter:card" content="summary">',
    `<script type="application/ld+json">${serializeStructuredData({ '@context': 'https://schema.org', '@graph': graph })}</script>`,
  ];
  return `<!doctype html>\n<html lang="en">\n<head>\n${head.join('\n')}\n</head>\n<body>${body}</body>\n</html>\n`;
}

async function writeOut(outDirectory: string, path: string, text: string): Promise<void> {
  const file = join(outDirectory, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}

function renderFontFaces(): string {
  return FONTS.map((font) => `@font-face{font-family:'${font.family}';font-style:${font.style};font-weight:${font.weight};font-display:swap;src:url('/fonts/${font.to}') format('woff2')}`).join('\n');
}

async function writeStatic(options: WriteSiteOptions): Promise<string> {
  const css = `${renderFontFaces()}\n${options.css}`;
  const stylesheet = `/assets/site-${createHash('sha256').update(css).digest('hex').slice(0, 12)}.css`;
  await writeOut(options.outDirectory, stylesheet, css);
  for (const font of [...FONTS, ...FONT_LICENCES]) await cp(font.from, join(options.outDirectory, 'fonts', font.to));
  await cp('site-public', options.outDirectory, { recursive: true });
  await cp(options.docsDirectory, join(options.outDirectory, 'docs'), { recursive: true });
  return stylesheet;
}

function renderIndexes(pages: readonly SitePage[]): { readonly llms: string; readonly llmsFull: string; readonly sitemap: string } {
  const llms = [
    '# paperfulpost',
    '',
    `> ${readCopy('COPY_SITE_HOME_DESCRIPTION')}`,
    '',
    'Every page has a Markdown twin; send `Accept: text/markdown` or add .md to the path.',
    '',
    '## Site',
    '',
    ...pages.map((page) => `- [${readCopy(page.titleKey)}](${SITE_ORIGIN}${markdownPathOf(page.path)}): ${readCopy(page.descriptionKey)}`),
    '',
    '## Developer docs',
    '',
    `- [Docs index for agents](${SITE_ORIGIN}/docs/llms.txt): quickstart, guides, API reference and errors as Markdown`,
    '',
  ].join('\n');
  const llmsFull = pages.map(renderSiteMarkdown).join('\n---\n\n');
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...pages.map((page) => `  <url><loc>${SITE_ORIGIN}${page.path}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');
  return { llms, llmsFull, sitemap };
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

// An internal link resolves when a file serves it: the path itself, its
// index.html, or (docs, which use clean URLs) the path plus .html.
async function resolvesTo(outDirectory: string, href: string): Promise<boolean> {
  const path = decodeURI(href.split(/[?#]/u)[0] ?? '');
  const base = join(outDirectory, path);
  return (await isFile(base)) || (await isFile(join(base, 'index.html'))) || (await isFile(`${base}.html`));
}

// Every internal href in the site's own pages and twins points at a file.
async function findBrokenLinks(outDirectory: string, pages: readonly SitePage[]): Promise<readonly string[]> {
  const broken: string[] = [];
  const files = [...pages.map((page) => join(outDirectory, htmlFileOf(page.path))), ...pages.map((page) => join(outDirectory, markdownPathOf(page.path)))];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    const hrefs = [...text.matchAll(/href="(\/[^"]*)"/gu), ...text.matchAll(new RegExp(`\\]\\(${SITE_ORIGIN}(/[^)]*)\\)`, 'gu'))].map((match) => match[1] ?? '');
    for (const href of hrefs) {
      if (!(await resolvesTo(outDirectory, href))) broken.push(`${file}: ${href}`);
    }
  }
  return broken;
}

export async function writeSite(options: WriteSiteOptions): Promise<WriteSiteResult> {
  const pages = listSitePages(options.day, options.legal);
  const unapprovedKeys = listCopyKeys().filter((key) => key.split('_')[1] === 'SITE' && !options.approvedCopyKeys.has(key));
  const missingFacts = (['effectiveDate', 'mailingAddress'] as const).filter((fact) => options.legal[fact] === null);
  if (options.production && (unapprovedKeys.length > 0 || missingFacts.length > 0)) return { refused: true, pages, unapprovedKeys, missingFacts, brokenLinks: [] };
  const stylesheet = await writeStatic(options);
  for (const page of [...pages, NOT_FOUND_PAGE]) {
    await writeOut(options.outDirectory, htmlFileOf(page.path), renderDocument(page, stylesheet));
    await writeOut(options.outDirectory, markdownPathOf(page.path), renderSiteMarkdown(page));
  }
  const indexes = renderIndexes(pages);
  await writeOut(options.outDirectory, 'llms.txt', indexes.llms);
  await writeOut(options.outDirectory, 'llms-full.txt', indexes.llmsFull);
  await writeOut(options.outDirectory, 'sitemap.xml', indexes.sitemap);
  await writeOut(options.outDirectory, 'robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`);
  return { refused: false, pages, unapprovedKeys, missingFacts, brokenLinks: await findBrokenLinks(options.outDirectory, pages) };
}
