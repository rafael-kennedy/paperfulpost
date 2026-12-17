// One marketing page as HTML (plan 0003). Rendered to static markup at
// build time; no script runs in the browser. Every word comes from the
// copy store; a draft still marked [Placeholder: ...] is drawn as one.
import { createContext, use, type ReactNode } from 'react';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import type { SiteAction, SiteCard, SiteCodeSample, SiteNavLink, SitePage, SiteSection } from '@/site/site-shared';
import { CodeBlock } from '@/ui/code-block';
import { DataTable } from '@/ui/data-table';
import { LinkButton } from '@/ui/link-button';

export type SiteFooterColumn = { readonly headingKey: CopyKey; readonly links: readonly SiteNavLink[] };

// True only in the copy review build (scripts/build-copy-review.ts), which
// needs every string marked so the editor can find and preview it.
const MarkAllCopy = createContext(false);

function Copy({ copyKey, values }: { readonly copyKey: CopyKey; readonly values?: Readonly<Record<string, string | number>> }) {
  const text = readCopy(copyKey, values);
  const placeholder = text.startsWith('[Placeholder');
  if (!placeholder && !use(MarkAllCopy)) return <>{text}</>;
  return <span className={placeholder ? 'copy-placeholder' : undefined} data-copy-key={copyKey}>{text}</span>;
}

function Actions({ actions }: { readonly actions: readonly SiteAction[] }) {
  return (
    <div className="flex flex-wrap gap-3">
      {actions.map((action) => <LinkButton key={action.href} href={action.href} tone={action.tone}><Copy copyKey={action.labelKey} /></LinkButton>)}
    </div>
  );
}

function Band({ id, children, tone = 'paper' }: { readonly id?: string; readonly children: ReactNode; readonly tone?: 'paper' | 'deep' }) {
  return (
    <section id={id} className={tone === 'deep' ? 'border-y border-rule bg-paper-deep' : ''}>
      <div className="mx-auto max-w-6xl px-6 py-16">{children}</div>
    </section>
  );
}

function SectionHeading({ copyKey }: { readonly copyKey: CopyKey }) {
  return (
    <div className="mb-8 flex flex-col gap-3">
      <span className="brand-rule" aria-hidden="true" />
      <h2 className="m-0 text-3xl"><Copy copyKey={copyKey} /></h2>
    </div>
  );
}

function Samples({ samples }: { readonly samples: readonly SiteCodeSample[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {samples.map((sample, index) => <CodeBlock key={sample.label} label={sample.label} code={sample.code} className={index === samples.length - 1 && index % 2 === 0 ? 'md:col-span-2' : undefined} />)}
    </div>
  );
}

function CardTitle({ card }: { readonly card: SiteCard }) {
  if (card.href === undefined) return <Copy copyKey={card.titleKey} />;
  return <a href={card.href} className="text-ink"><Copy copyKey={card.titleKey} /></a>;
}

function Cards({ cards, numbered }: { readonly cards: readonly SiteCard[]; readonly numbered: boolean }) {
  return (
    <ol className={`m-0 grid list-none gap-6 p-0 sm:grid-cols-2 ${numbered || cards.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
      {cards.map((card, index) => (
        <li key={card.titleKey} className="flex flex-col gap-3 rounded-card border border-rule bg-paper p-6 shadow-sheet">
          {numbered ? <span className="font-mono text-sm text-ink-green" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span> : null}
          <h3 className="m-0 text-xl"><CardTitle card={card} /></h3>
          <p className="m-0 text-ink-soft"><Copy copyKey={card.bodyKey} /></p>
        </li>
      ))}
    </ol>
  );
}

function Hero({ section }: { readonly section: Extract<SiteSection, { kind: 'hero' }> }) {
  return (
    <section className="border-b border-rule">
      <div className={`mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 ${section.sample === undefined ? '' : 'lg:grid-cols-hero'}`}>
        <div className="flex max-w-2xl flex-col gap-6">
          <h1 className="m-0 text-3xl sm:text-4xl"><Copy copyKey={section.headingKey} /></h1>
          <p className="m-0 text-xl text-ink-soft"><Copy copyKey={section.bodyKey} /></p>
          <Actions actions={section.actions} />
        </div>
        {section.sample === undefined ? null : <CodeBlock label={section.sample.label} code={section.sample.code} />}
      </div>
    </section>
  );
}

function PriceCell({ row }: { readonly row: Extract<SiteSection, { kind: 'prices' }>['rows'][number] }) {
  return (
    <span className="flex flex-col items-end">
      <span className="text-xl font-semibold">{row.price}</span>
      {row.upcoming === undefined ? null : <span className="text-sm text-ink-faint"><Copy copyKey="COPY_SITE_UPCOMING" values={{ price: row.upcoming.price, date: row.upcoming.effectiveFrom }} /></span>}
    </span>
  );
}

function Lead({ copyKey, className }: { readonly copyKey: CopyKey | undefined; readonly className: string }) {
  return copyKey === undefined ? null : <p className={className}><Copy copyKey={copyKey} /></p>;
}

function ListSection({ section }: { readonly section: Extract<SiteSection, { kind: 'list' }> }) {
  return (
    <Band>
      <SectionHeading copyKey={section.headingKey} />
      <Lead copyKey={section.bodyKey} className="mb-6 max-w-3xl text-lg text-ink-soft" />
      <ul className="m-0 grid list-none gap-x-8 gap-y-3 p-0 md:grid-cols-2">
        {section.itemKeys.map((key) => (
          <li key={key} className="flex gap-3 border-b border-rule pb-3"><span className="text-manila-edge" aria-hidden="true">&#10003;</span><Copy copyKey={key} /></li>
        ))}
      </ul>
      {section.action === undefined ? null : <div className="mt-8"><Actions actions={[section.action]} /></div>}
    </Band>
  );
}

function SectionView({ section }: { readonly section: SiteSection }) {
  switch (section.kind) {
    case 'hero':
      return <Hero section={section} />;
    case 'prose':
      return (
        <Band>
          <div className="max-w-3xl">
            <SectionHeading copyKey={section.headingKey} />
            {section.bodyKeys.map((key) => <p key={key} className="text-lg text-ink-soft"><Copy copyKey={key} /></p>)}
          </div>
        </Band>
      );
    case 'steps':
      return <Band tone="deep"><SectionHeading copyKey={section.headingKey} /><Cards cards={section.steps} numbered /></Band>;
    case 'cards':
      return (
        <Band>
          <SectionHeading copyKey={section.headingKey} />
          <Lead copyKey={section.bodyKey} className="mb-8 max-w-3xl text-lg text-ink-soft" />
          <Cards cards={section.cards} numbered={false} />
        </Band>
      );
    case 'code':
      return (
        <Band tone="deep">
          <SectionHeading copyKey={section.headingKey} />
          <p className="mb-8 max-w-3xl text-lg text-ink-soft"><Copy copyKey={section.bodyKey} /></p>
          <Samples samples={section.samples} />
        </Band>
      );
    case 'prices':
      return (
        <Band>
          <SectionHeading copyKey={section.headingKey} />
          <DataTable
            caption={<Copy copyKey={section.headingKey} />}
            columns={[{ label: <Copy copyKey="COPY_SITE_PRICE_HEADER_ITEM" /> }, { label: <Copy copyKey="COPY_SITE_PRICE_HEADER_UNIT" /> }, { label: <Copy copyKey="COPY_SITE_PRICE_HEADER_PRICE" />, align: 'end' }]}
            rows={section.rows.map((row) => [<Copy key="label" copyKey={row.labelKey} />, <span key="unit" className="text-ink-soft"><Copy copyKey={row.unitKey} /></span>, <PriceCell key="price" row={row} />])}
          />
          <p className="mt-4 max-w-3xl text-ink-soft"><Copy copyKey={section.noteKey} /></p>
        </Band>
      );
    case 'examples':
      return (
        <Band tone="deep">
          <SectionHeading copyKey={section.headingKey} />
          <DataTable
            caption={<Copy copyKey={section.headingKey} />}
            columns={[{ label: <Copy copyKey="COPY_SITE_EXAMPLE_HEADER_DOCUMENT" /> }, { label: <Copy copyKey="COPY_SITE_EXAMPLE_HEADER_TOTAL" />, align: 'end' }]}
            rows={section.rows.map((row) => [
              <Copy key="label" copyKey={row.unbranded ? 'COPY_SITE_EXAMPLE_UNBRANDED' : 'COPY_SITE_EXAMPLE_PAGES'} values={{ pages: row.pages }} />,
              <span key="total" className="text-xl font-semibold">{row.total}</span>,
            ])}
          />
        </Band>
      );
    case 'list':
      return <ListSection section={section} />;
    case 'call':
      return (
        <section className="bg-ink text-paper">
          <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-16">
            <h2 className="m-0 text-3xl"><Copy copyKey={section.headingKey} /></h2>
            <p className="m-0 max-w-3xl text-lg text-rule"><Copy copyKey={section.bodyKey} /></p>
            <div className="flex flex-wrap gap-3">
              {section.actions.map((action) => <LinkButton key={action.href} href={action.href} tone="secondary"><Copy copyKey={action.labelKey} /></LinkButton>)}
            </div>
          </div>
        </section>
      );
  }
}

function Header({ nav, currentPath }: { readonly nav: readonly SiteNavLink[]; readonly currentPath: string }) {
  return (
    <header className="border-b border-rule bg-paper">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
        <a href="/" aria-label={readCopy('COPY_SITE_HOME_LINK')} className="flex items-center">
          <img src="/brand/paperfulpost-logo.svg" alt="" width="196" height="100" className="h-14 w-auto" />
        </a>
        <nav aria-label={readCopy('COPY_SITE_NAV_LABEL')}>
          <ul className="m-0 flex list-none flex-wrap gap-x-6 gap-y-2 p-0 text-base">
            {nav.map((link) => (
              <li key={link.href}>
                <a href={link.href} aria-current={link.href === currentPath ? 'page' : undefined} className={link.href === currentPath ? "text-ink underline" : "text-ink no-underline hover:underline"}><Copy copyKey={link.labelKey} /></a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}

function Footer({ columns, markdownHref }: { readonly columns: readonly SiteFooterColumn[]; readonly markdownHref: string }) {
  return (
    <footer className="border-t border-rule bg-paper-deep">
      <div className="mx-auto grid max-w-6xl gap-8 px-6 py-12 sm:grid-cols-2 lg:grid-cols-5">
        <div className="flex flex-col gap-3">
          <img src="/brand/paperfulpost-logo.svg" alt="" width="196" height="100" className="h-12 w-auto self-start" />
          <p className="m-0 text-sm text-ink-faint"><Copy copyKey="COPY_SITE_FOOTER_NOTE" /></p>
          <a href={markdownHref} className="text-sm" type="text/markdown"><Copy copyKey="COPY_SITE_MARKDOWN_LINK" /></a>
        </div>
        {columns.map((column) => (
          <div key={column.headingKey}>
            <h2 className="m-0 mb-3 font-serif text-sm font-semibold text-ink-soft"><Copy copyKey={column.headingKey} /></h2>
            <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
              {column.links.map((link) => <li key={link.href}><a href={link.href} className="text-ink"><Copy copyKey={link.labelKey} /></a></li>)}
            </ul>
          </div>
        ))}
      </div>
    </footer>
  );
}

// The body of one page: skip link, header, sections, footer.
export function SitePageView({ page, nav, footer, markdownHref, markAllCopy = false }: { readonly page: SitePage; readonly nav: readonly SiteNavLink[]; readonly footer: readonly SiteFooterColumn[]; readonly markdownHref: string; readonly markAllCopy?: boolean }) {
  return (
    <MarkAllCopy value={markAllCopy}>
      <a href="#main" className="skip-link"><Copy copyKey="COPY_SITE_SKIP_LINK" /></a>
      <Header nav={nav} currentPath={page.path} />
      <main id="main">
        {page.sections.map((section, index) => <SectionView key={index} section={section} />)}
      </main>
      <Footer columns={footer} markdownHref={markdownHref} />
    </MarkAllCopy>
  );
}
