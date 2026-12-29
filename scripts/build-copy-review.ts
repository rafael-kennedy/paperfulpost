// pnpm copy:review: builds the copy review page into
// tmp/copy-review/, which Claude publishes as an artifact for Rafael. It
// holds an inventory of every copy key (where it shows, its role, its
// {name} variables, any length limit and the original placeholder hint)
// and one preview file per site page with every string marked, so the
// editor can scroll to a string and show edits live. Bundled by
// vite.site.config.ts like build-site.ts. Optional argument: a JSON file
// of hints, { KEY: "[Placeholder: ...]" }, from before drafts were filled.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { listCopyKeys } from '@/copy/copy-shared';
import drafts from '@/copy/copy-drafts.json';
import approvals from '@/copy/copy-approvals.json';
import { listApprovedCopyKeys } from '@/copy/read-copy-approvals';
import { NOT_FOUND_PAGE, SITE_FOOTER, SITE_NAV, listSitePages } from '@/site/list-site-pages';
import { SitePageView } from '@/site/site-page-view';
import type { SitePage } from '@/site/site-shared';
import css from '@/site/site-styles.css?inline';
import { FONTS, markdownPathOf } from '@/site/write-site';

type ReviewItem = {
  key: string; group: string; role: string; text: string; hint: string; variables: string[];
  limit: number | null; page: string | null; shot: string | null; alsoOn: string[]; tacit: boolean;
};

const OUT = 'tmp/copy-review';
const ROLES: Readonly<Record<string, string>> = {
  h1: 'Page headline', h2: 'Section heading', h3: 'Card title', p: 'Paragraph', li: 'List item',
  a: 'Link or button', th: 'Table column header', td: 'Table cell', caption: 'Table caption',
};
const APP_GROUPS: Readonly<Record<string, { readonly label: string; readonly shot: string }>> = {
  SIGNER: { label: 'App: signer page', shot: 'shots/app-signer-page.png' },
  COVER: { label: 'Printed: cover sheet', shot: 'shots/sheets-1.png' },
  RETURN: { label: 'Printed: return sheet', shot: 'shots/sheets-3.png' },
  APPENDED: { label: 'Printed: appended signature page', shot: 'shots/sheets-2.png' },
  INTAKE: { label: 'App: scan intake (staff, local only)', shot: 'shots/app-dev-intake.png' },
};

function slugOf(page: SitePage): string {
  return page.path === '/' ? 'home' : page.path.replace(/^\/|\/$/gu, '').replaceAll('/', '-');
}

function labelOf(page: SitePage): string {
  return page.path === '/' ? 'Home' : page.path;
}

// Each marked string's key and the tag of the element around it.
function findMarks(html: string): { readonly key: string; readonly role: string }[] {
  return [...html.matchAll(/data-copy-key="([A-Z0-9_]+)"/gu)].map((match) => {
    const before = html.slice(0, match.index);
    const tags = [...before.matchAll(/<(h1|h2|h3|p|li|a|th|td|caption)[\s>]/gu)];
    const tag = tags.at(-1)?.[1] ?? '';
    return { key: match[1] ?? '', role: ROLES[tag] ?? 'Text' };
  });
}

const PREVIEW_SCRIPT = `
document.addEventListener('click', function (event) {
  event.preventDefault();
  var marked = event.target.closest('[data-copy-key]');
  if (marked) parent.postMessage({ type: 'select', key: marked.dataset.copyKey }, '*');
}, true);
window.addEventListener('message', function (event) {
  var data = event.data || {};
  var nodes = document.querySelectorAll('[data-copy-key="' + String(data.key).replace(/[^A-Z0-9_]/g, '') + '"]');
  if (data.type === 'text') nodes.forEach(function (node) { node.textContent = data.text; });
  if (data.type === 'focus') {
    document.querySelectorAll('.review-focus').forEach(function (node) { node.classList.remove('review-focus'); });
    nodes.forEach(function (node) { node.classList.add('review-focus'); });
    if (nodes[0]) nodes[0].scrollIntoView({ block: 'center' });
  }
});
parent.postMessage({ type: 'ready', page: document.body.dataset.page }, '*');`;

const PREVIEW_STYLE = `[data-copy-key]{cursor:pointer}.review-focus{outline:3px solid #2bb57e;outline-offset:3px;background:rgba(43,181,126,.12)}`;

function renderPreview(page: SitePage, slug: string): string {
  const fonts = FONTS.map((font) => `@font-face{font-family:'${font.family}';font-style:${font.style};font-weight:${font.weight};font-display:swap;src:url('fonts/${font.to}') format('woff2')}`).join('\n');
  const body = renderToStaticMarkup(createElement(SitePageView, { page, nav: SITE_NAV, footer: SITE_FOOTER, markdownHref: markdownPathOf(page.path), markAllCopy: true }))
    .replaceAll('src="/brand/', 'src="brand/');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${fonts}\n${css}\n${PREVIEW_STYLE}</style></head><body data-page="${slug}">${body}<script>${PREVIEW_SCRIPT}</script></body></html>`;
}

async function readHints(): Promise<Readonly<Record<string, string>>> {
  const path = process.argv[2];
  return path === undefined ? {} : JSON.parse(await readFile(path, 'utf8'));
}

function variablesOf(text: string): string[] {
  return [...text.matchAll(/\{([a-z]+)\}/gu)].map((match) => match[1] ?? '');
}

const hints = await readHints();
// Keys Claude approved under Rafael's tacit-approval instruction, still
// matching their text. The page lists them apart so he can skip or
// override them.
const approvedNow = listApprovedCopyKeys();
const approvalRecords: Readonly<Record<string, { readonly sha256: string; readonly basis?: string }>> = approvals.en;
const tacitKeys = new Set([...approvedNow].filter((key) => approvalRecords[key]?.basis === 'tacit'));
const text = drafts.en as Readonly<Record<string, string>>;
const items = new Map<string, ReviewItem>();
const pages = [...listSitePages(new Date().toISOString().slice(0, 10), { effectiveDate: null, mailingAddress: null }), NOT_FOUND_PAGE];
const pageCount = new Map<string, number>();
await mkdir(join(OUT, 'pages'), { recursive: true });

function addItem(key: string, fields: Partial<ReviewItem> & { readonly group: string; readonly role: string }): void {
  const existing = items.get(key);
  if (existing !== undefined) {
    if (fields.group !== existing.group && !existing.alsoOn.includes(fields.group)) existing.alsoOn.push(fields.group);
    return;
  }
  const value = text[key] ?? '';
  items.set(key, { key, text: value, hint: hints[key] ?? (value.startsWith('[Placeholder') ? value : ''), variables: variablesOf(value), limit: null, page: null, shot: null, alsoOn: [], tacit: tacitKeys.has(key), ...fields });
}

for (const page of pages) {
  const slug = slugOf(page);
  const html = renderPreview(page, slug);
  await writeFile(join(OUT, 'pages', `${slug}.html`), html);
  addItem(page.titleKey, { group: labelOf(page), role: 'Browser tab and search result title', limit: 60, page: slug });
  addItem(page.descriptionKey, { group: labelOf(page), role: 'Search result description', limit: 155, page: slug });
  const marks = findMarks(html);
  for (const key of new Set(marks.map((mark) => mark.key))) pageCount.set(key, (pageCount.get(key) ?? 0) + 1);
  for (const mark of marks) addItem(mark.key, { group: labelOf(page), role: mark.role, page: slug });
}
// Strings on every page (header and footer) form their own group.
for (const [key, count] of pageCount) {
  if (count === pages.length) items.set(key, { ...(items.get(key) as ReviewItem), group: 'Every page: header and footer', alsoOn: [] });
}
for (const key of listCopyKeys().filter((key) => !items.has(key))) {
  const area = key.split('_')[1] ?? '';
  const app = APP_GROUPS[area];
  if (app !== undefined) addItem(key, { group: app.label, role: 'App text', shot: app.shot });
  else addItem(key, { group: 'Every page: header and footer', role: 'Screen reader label (not visible)', page: 'home' });
}

await cp('site-public/brand', join(OUT, 'pages', 'brand'), { recursive: true });
for (const font of FONTS) await cp(font.from, join(OUT, 'pages', 'fonts', font.to));
const inventory = JSON.stringify({ builtAt: new Date().toISOString(), pages: pages.map((page) => ({ slug: slugOf(page), label: labelOf(page) })), items: [...items.values()] }).replaceAll('<', '\\u003c');
const template = await readFile('scripts/copy-review/editor.html', 'utf8');
await writeFile(join(OUT, 'index.html'), template.replace('/*INVENTORY*/null', inventory));
console.log(`Copy review: ${String(items.size)} items, ${String(pages.length)} page previews in ${OUT}/.`);
