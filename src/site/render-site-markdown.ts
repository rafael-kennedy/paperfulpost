// One marketing page as Markdown: the twin agents read. It
// switches over the same sections as site-page-view.tsx, so the two say
// the same things. Links are absolute so a twin read out of context works.
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { SITE_ORIGIN, type SiteAction, type SiteCard, type SiteCodeSample, type SitePage, type SiteSection } from '@/site/site-shared';

function absolute(href: string): string {
  return href.startsWith('/') ? `${SITE_ORIGIN}${href}` : href;
}

function renderActions(actions: readonly SiteAction[]): string {
  return actions.map((action) => `[${readCopy(action.labelKey)}](${absolute(action.href)})`).join(' · ');
}

function renderSamples(samples: readonly SiteCodeSample[]): string {
  return samples.map((sample) => `${sample.label}:\n\n\`\`\`${sample.language}\n${sample.code}\n\`\`\``).join('\n\n');
}

function renderCards(cards: readonly SiteCard[], numbered: boolean): string {
  return cards.map((card, index) => {
    const title = card.href === undefined ? readCopy(card.titleKey) : `[${readCopy(card.titleKey)}](${absolute(card.href)})`;
    return `${numbered ? `${String(index + 1)}.` : '-'} **${title}**: ${readCopy(card.bodyKey)}`;
  }).join('\n');
}

function optional(key: CopyKey | undefined): readonly string[] {
  return key === undefined ? [] : [readCopy(key)];
}

function renderPrices(section: Extract<SiteSection, { kind: 'prices' }>): string {
  const rows = section.rows.map((row) => {
    const upcoming = row.upcoming === undefined ? '' : ` (${readCopy('COPY_SITE_UPCOMING', { price: row.upcoming.price, date: row.upcoming.effectiveFrom })})`;
    return `| ${readCopy(row.labelKey)} | ${readCopy(row.unitKey)} | ${row.price}${upcoming} |`;
  });
  const header = `| ${readCopy('COPY_SITE_PRICE_HEADER_ITEM')} | ${readCopy('COPY_SITE_PRICE_HEADER_UNIT')} | ${readCopy('COPY_SITE_PRICE_HEADER_PRICE')} |\n|---|---|---:|`;
  return [heading(section.headingKey), [header, ...rows].join('\n'), readCopy(section.noteKey)].join('\n\n');
}

function renderExamples(section: Extract<SiteSection, { kind: 'examples' }>): string {
  const header = `| ${readCopy('COPY_SITE_EXAMPLE_HEADER_DOCUMENT')} | ${readCopy('COPY_SITE_EXAMPLE_HEADER_TOTAL')} |\n|---|---:|`;
  const rows = section.rows.map((row) => `| ${readCopy(row.unbranded ? 'COPY_SITE_EXAMPLE_UNBRANDED' : 'COPY_SITE_EXAMPLE_PAGES', { pages: row.pages })} | ${row.total} |`);
  return [heading(section.headingKey), [header, ...rows].join('\n')].join('\n\n');
}

function renderList(section: Extract<SiteSection, { kind: 'list' }>): string {
  return [
    heading(section.headingKey),
    ...optional(section.bodyKey),
    section.itemKeys.map((key) => `- ${readCopy(key)}`).join('\n'),
    ...(section.action === undefined ? [] : [renderActions([section.action])]),
  ].join('\n\n');
}

function renderHero(section: Extract<SiteSection, { kind: 'hero' }>): string {
  return [readCopy(section.bodyKey), renderActions(section.actions), ...(section.samples === undefined ? [] : [renderSamples(section.samples)])].join('\n\n');
}

function renderStates(section: Extract<SiteSection, { kind: 'states' }>): string {
  const rows = section.rows.map((row) => `- \`${row.state}\`: ${readCopy(row.labelKey)}${row.human === true ? ` (${readCopy(section.noteKey)})` : ''}`);
  return [heading(section.headingKey), readCopy(section.bodyKey), rows.join('\n')].join('\n\n');
}

function renderTextSection(section: Extract<SiteSection, { kind: 'prose' | 'call' }>): string {
  if (section.kind === 'prose') return [heading(section.headingKey), ...section.bodyKeys.map((key) => readCopy(key))].join('\n\n');
  return [heading(section.headingKey), readCopy(section.bodyKey), renderActions(section.actions)].join('\n\n');
}

function heading(key: CopyKey): string {
  return `## ${readCopy(key)}`;
}

function renderSection(section: SiteSection): string {
  if (isDataSection(section)) return renderDataSection(section);
  switch (section.kind) {
    case 'hero':
      return renderHero(section);
    case 'prose':
    case 'call':
      return renderTextSection(section);
    case 'steps':
      return [heading(section.headingKey), renderCards(section.steps, true)].join('\n\n');
    case 'cards':
      return [heading(section.headingKey), ...optional(section.bodyKey), renderCards(section.cards, false)].join('\n\n');
    case 'code':
      return [heading(section.headingKey), readCopy(section.bodyKey), renderSamples(section.samples)].join('\n\n');
    case 'document':
      return readCopy(section.bodyKey, section.values);
  }
}

// The sections built from lists and tables, split out to keep each switch
// small (complexity rule).
type DataSection = Extract<SiteSection, { kind: 'states' | 'prices' | 'examples' | 'list' }>;
const DATA_KINDS: ReadonlySet<SiteSection['kind']> = new Set(['states', 'prices', 'examples', 'list']);

function isDataSection(section: SiteSection): section is DataSection {
  return DATA_KINDS.has(section.kind);
}

function renderDataSection(section: DataSection): string {
  switch (section.kind) {
    case 'states':
      return renderStates(section);
    case 'prices':
      return renderPrices(section);
    case 'examples':
      return renderExamples(section);
    case 'list':
      return renderList(section);
  }
}

export function renderSiteMarkdown(page: SitePage): string {
  const hero = page.sections.find((section) => section.kind === 'hero');
  const title = hero === undefined ? readCopy(page.titleKey) : [readCopy(hero.headingKey), ...optional(hero.markKey)].join(' ');
  return `# ${title}\n\n> ${readCopy(page.descriptionKey)}\n\n${page.sections.map(renderSection).join('\n\n')}\n`;
}
