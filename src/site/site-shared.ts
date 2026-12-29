// The marketing site's page model: each page is a list of
// sections, a closed union. The HTML view (site-page-view.tsx) and the
// Markdown twin (render-site-markdown.ts) both switch over it
// exhaustively, so a new section kind breaks typecheck in both until both
// render it, and the two can never say different things.
import type { CopyKey } from '@/copy/copy-shared';
import type { CodeSample } from '@/ui/code-block';

// The public origin. Canonical URLs, the sitemap and llms.txt use it.
export const SITE_ORIGIN = 'https://paperfulpost.com';

// Where enterprise interest goes until a form exists.
export const ENTERPRISE_CONTACT_HREF = 'mailto:hello@paperfulpost.com';

export type SiteAction = { readonly labelKey: CopyKey; readonly href: string; readonly tone: 'primary' | 'secondary' };

export type SiteCodeSample = CodeSample;

export type SiteCard = { readonly titleKey: CopyKey; readonly bodyKey: CopyKey; readonly href?: string };

export type SitePriceRow = {
  readonly labelKey: CopyKey;
  readonly price: string;
  readonly unitKey: CopyKey;
  readonly upcoming?: { readonly price: string; readonly effectiveFrom: string };
};

// One state of a signature request, as the states section lists it.
// `human` marks the state only the signer can move past.
type SiteStateRow = { readonly state: string; readonly labelKey: CopyKey; readonly human?: true };

export type SiteExampleRow = { readonly pages: number; readonly unbranded: boolean; readonly total: string };

export type SiteSection =
  // markKey: words after the heading, drawn circled in pen.
  | { readonly kind: 'hero'; readonly headingKey: CopyKey; readonly markKey?: CopyKey; readonly bodyKey: CopyKey; readonly actions: readonly SiteAction[]; readonly samples?: readonly SiteCodeSample[] }
  | { readonly kind: 'states'; readonly headingKey: CopyKey; readonly bodyKey: CopyKey; readonly rows: readonly SiteStateRow[]; readonly noteKey: CopyKey }
  | { readonly kind: 'prose'; readonly headingKey: CopyKey; readonly bodyKeys: readonly CopyKey[] }
  | { readonly kind: 'steps'; readonly headingKey: CopyKey; readonly steps: readonly SiteCard[] }
  | { readonly kind: 'cards'; readonly headingKey: CopyKey; readonly bodyKey?: CopyKey; readonly cards: readonly SiteCard[] }
  | { readonly kind: 'code'; readonly headingKey: CopyKey; readonly bodyKey: CopyKey; readonly samples: readonly SiteCodeSample[] }
  | { readonly kind: 'prices'; readonly headingKey: CopyKey; readonly rows: readonly SitePriceRow[]; readonly noteKey: CopyKey }
  | { readonly kind: 'examples'; readonly headingKey: CopyKey; readonly rows: readonly SiteExampleRow[] }
  | { readonly kind: 'list'; readonly headingKey: CopyKey; readonly bodyKey?: CopyKey; readonly itemKeys: readonly CopyKey[]; readonly action?: SiteAction }
  | { readonly kind: 'call'; readonly headingKey: CopyKey; readonly bodyKey: CopyKey; readonly actions: readonly SiteAction[] }
  // A long document (terms, privacy, DPA) whose body is one Markdown copy key.
  // values fill its {effective} and {address} tokens.
  | { readonly kind: 'document'; readonly headingKey: CopyKey; readonly bodyKey: CopyKey; readonly values: Readonly<Record<string, string>> };

// The facts the legal pages print. null until known: the mailing address is
// the api Worker's production MAIL_FROM_ADDRESS, and the effective date is
// the day the site first went live (src/site/site-launch.json). A production
// build refuses while either is null.
export type LegalFacts = {
  readonly effectiveDate: string | null;
  readonly mailingAddress: string | null;
};

export type SitePage = {
  // The served path: '/' or '/pricing/' style, always with a trailing slash.
  readonly path: string;
  readonly titleKey: CopyKey;
  readonly descriptionKey: CopyKey;
  readonly sections: readonly SiteSection[];
  // Extra structured data (schema.org) for the page, besides Organization.
  readonly structuredData?: Readonly<Record<string, unknown>>;
};

export type SiteNavLink = { readonly labelKey: CopyKey; readonly href: string };
