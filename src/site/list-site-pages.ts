// The marketing site's pages, as data. Build-time code: it
// prices the pricing page with billing's own priceRequest over the list
// prices, so the site shows what a request is charged. Every word is a
// copy key; code samples are code, not copy.
import { LIST_PRICES, selectPricesInEffect, selectUpcomingPrices, type PriceLineCode } from '@/billing/billing-shared';
import { priceRequest } from '@/billing/billing-contract';
import type { CopyKey } from '@/copy/copy-shared';
import { ENTERPRISE_CONTACT_HREF, SITE_ORIGIN, type SiteAction, type SiteCodeSample, type SiteExampleRow, type SiteNavLink, type LegalFacts, type SitePage, type SitePriceRow, type SiteSection } from '@/site/site-shared';

export const SITE_NAV: readonly SiteNavLink[] = [
  { labelKey: 'COPY_SITE_NAV_PRODUCT', href: '/product/' },
  { labelKey: 'COPY_SITE_NAV_USE_CASES', href: '/use-cases/' },
  { labelKey: 'COPY_SITE_NAV_AGENTS', href: '/agents/' },
  { labelKey: 'COPY_SITE_NAV_PRICING', href: '/pricing/' },
  { labelKey: 'COPY_SITE_NAV_ENTERPRISE', href: '/enterprise/' },
  { labelKey: 'COPY_SITE_NAV_DOCS', href: '/docs/' },
];

export const SITE_FOOTER: readonly { readonly headingKey: CopyKey; readonly links: readonly SiteNavLink[] }[] = [
  { headingKey: 'COPY_SITE_FOOTER_PRODUCT', links: [
    { labelKey: 'COPY_SITE_NAV_PRODUCT', href: '/product/' },
    { labelKey: 'COPY_SITE_NAV_PRICING', href: '/pricing/' },
    { labelKey: 'COPY_SITE_NAV_ENTERPRISE', href: '/enterprise/' },
    { labelKey: 'COPY_SITE_NAV_SECURITY', href: '/security/' },
  ] },
  { headingKey: 'COPY_SITE_FOOTER_USE_CASES', links: [
    { labelKey: 'COPY_SITE_HIRING_TITLE', href: '/use-cases/hiring/' },
    { labelKey: 'COPY_SITE_IMMIGRATION_TITLE', href: '/use-cases/immigration/' },
    { labelKey: 'COPY_SITE_CHECKPOINTS_TITLE', href: '/use-cases/agent-checkpoints/' },
  ] },
  { headingKey: 'COPY_SITE_FOOTER_DEVELOPERS', links: [
    { labelKey: 'COPY_SITE_NAV_DOCS', href: '/docs/' },
    { labelKey: 'COPY_SITE_LINK_QUICKSTART', href: '/docs/quickstart' },
    { labelKey: 'COPY_SITE_LINK_API_REFERENCE', href: '/docs/reference/signature-requests' },
    { labelKey: 'COPY_SITE_NAV_AGENTS', href: '/agents/' },
    { labelKey: 'COPY_SITE_LINK_LLMS_TXT', href: '/llms.txt' },
  ] },
  { headingKey: 'COPY_SITE_FOOTER_LEGAL', links: [
    { labelKey: 'COPY_SITE_TERMS_TITLE', href: '/legal/terms/' },
    { labelKey: 'COPY_SITE_PRIVACY_TITLE', href: '/legal/privacy/' },
    { labelKey: 'COPY_SITE_DPA_TITLE', href: '/legal/dpa/' },
  ] },
];

const REQUEST_STATES: SiteSection = {
  kind: 'states',
  headingKey: 'COPY_SITE_STATES_HEADING',
  bodyKey: 'COPY_SITE_STATES_BODY',
  noteKey: 'COPY_SITE_STATES_NOTE',
  rows: [
    { state: 'awaiting_signer', labelKey: 'COPY_SITE_STATE_AWAITING', human: true },
    { state: 'processing', labelKey: 'COPY_SITE_STATE_PROCESSING' },
    { state: 'completed', labelKey: 'COPY_SITE_STATE_COMPLETED' },
  ],
};

const READ_DOCS: SiteAction = { labelKey: 'COPY_SITE_ACTION_READ_DOCS', href: '/docs/quickstart', tone: 'primary' };
const SEE_PRICING: SiteAction = { labelKey: 'COPY_SITE_ACTION_SEE_PRICING', href: '/pricing/', tone: 'secondary' };
const CONTACT_SALES: SiteAction = { labelKey: 'COPY_SITE_ACTION_CONTACT', href: ENTERPRISE_CONTACT_HREF, tone: 'primary' };

const CREATE_CURL: SiteCodeSample = {
  label: 'curl',
  language: 'bash',
  code: `curl https://api.paperfulpost.com/v1/signature_requests \\
  -u "$PAPERFUL_KEY:" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -F file=@agreement.pdf \\
  -F "signer[name]=Example Holdings Test Co"`,
};

const APPLY_TS: SiteCodeSample = {
  label: 'apply.ts',
  language: 'ts',
  code: `// Anyone, or anything, can submit the form.
app.post('/apply', async (c) => {
  const application = await saveApplication(await c.req.json());
  const request = await pf.signatureRequests.create({
    file: uploadFromPath(attestationPdfFor(application)),
    signer: { name: application.name },
    metadata: { application: application.id },
  });
  return c.json({ next: request.signer_url }); // print, sign, mail
});

// Only applications with a signed page reach a reviewer.
const event = await pf.webhooks.verify(rawBody, headers);
if (event.type === 'signature_request.completed') {
  await moveToReview(event.data.object.metadata.application);
}`,
};

const CREATE_TS: SiteCodeSample = {
  label: 'TypeScript',
  language: 'ts',
  code: `import { createPaperful } from 'paperful';
import { uploadFromPath } from 'paperful/node';

const pf = createPaperful(process.env.PAPERFUL_KEY!);
const request = await pf.signatureRequests.create({
  file: uploadFromPath('agreement.pdf'),
  signer: { name: 'Example Holdings Test Co' },
});
// request.signer_url: give it to the signer`,
};

const CREATE_PYTHON: SiteCodeSample = {
  label: 'Python',
  language: 'python',
  code: `import os
from pathlib import Path

from paperful import Paperful

pf = Paperful(os.environ["PAPERFUL_KEY"])
request = pf.signature_requests.create(
    file=Path("agreement.pdf"),
    signer={"name": "Example Holdings Test Co"},
)`,
};

const WEBHOOK_TS: SiteCodeSample = {
  label: 'Webhook',
  language: 'ts',
  code: `const event = await pf.webhooks.verify(rawBody, headers);
if (event.type === 'signature_request.completed') {
  const result = event.data.object.result;
}`,
};

const MCP_CONFIG: SiteCodeSample = {
  label: 'MCP config',
  language: 'json',
  code: `{
  "mcpServers": {
    "paperful": {
      "command": "node",
      "args": ["packages/paperful-mcp/dist/mcp-main.js"],
      "env": { "PAPERFUL_KEY": "pfp_test_..." }
    }
  }
}`,
};

const AGENTS_SNIPPET: SiteCodeSample = {
  label: 'AGENTS.md',
  language: 'markdown',
  code: `## Wet signatures
For a signature in ink on paper, use the paperfulpost API.
Docs as Markdown: ${SITE_ORIGIN}/docs/llms.txt`,
};

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function describeLine(line: PriceLineCode): { readonly labelKey: CopyKey; readonly unitKey: CopyKey } {
  switch (line) {
    case 'pages': return { labelKey: 'COPY_SITE_PRICE_PAGES', unitKey: 'COPY_SITE_UNIT_PAGE' };
    case 'minimum': return { labelKey: 'COPY_SITE_PRICE_MINIMUM', unitKey: 'COPY_SITE_UNIT_REQUEST' };
    case 'creation_fee': return { labelKey: 'COPY_SITE_PRICE_CREATION_FEE', unitKey: 'COPY_SITE_UNIT_CREATION_FEE' };
    case 'unbranded': return { labelKey: 'COPY_SITE_PRICE_UNBRANDED', unitKey: 'COPY_SITE_UNIT_ADD_REQUEST' };
    case 'attestation': return { labelKey: 'COPY_SITE_PRICE_ATTESTATION', unitKey: 'COPY_SITE_UNIT_ADD_REQUEST' };
    case 'outbound_mail': return { labelKey: 'COPY_SITE_PRICE_OUTBOUND_MAIL', unitKey: 'COPY_SITE_UNIT_ADD_REQUEST' };
    case 'hold_first_year': return { labelKey: 'COPY_SITE_PRICE_HOLD_FIRST', unitKey: 'COPY_SITE_UNIT_FIRST_YEAR' };
    case 'hold_further_year': return { labelKey: 'COPY_SITE_PRICE_HOLD_FURTHER', unitKey: 'COPY_SITE_UNIT_FURTHER_YEAR' };
    case 'release': return { labelKey: 'COPY_SITE_PRICE_RELEASE', unitKey: 'COPY_SITE_UNIT_PLUS_POSTAGE' };
  }
}

function buildPriceRows(lines: readonly PriceLineCode[], day: string): readonly SitePriceRow[] {
  const current = selectPricesInEffect(LIST_PRICES, day);
  const upcoming = selectUpcomingPrices(LIST_PRICES, day);
  return lines.flatMap((line) => {
    const cents = current.get(line);
    if (cents === undefined) return [];
    const next = upcoming.find((row) => row.line === line);
    return [{ ...describeLine(line), price: formatCents(cents), ...(next === undefined ? {} : { upcoming: { price: formatCents(next.cents), effectiveFrom: next.effectiveFrom } }) }];
  });
}

const EXAMPLES: readonly { readonly pages: number; readonly unbranded: boolean }[] = [
  { pages: 1, unbranded: false },
  { pages: 4, unbranded: false },
  { pages: 10, unbranded: false },
  { pages: 10, unbranded: true },
];

// A worked example is a page-count request and nothing else: no add-ons.
const EXAMPLE_OPTIONS = { mode: 'live', attestation: false, holdDays: null, mail: 'none' } as const;

function buildExamples(day: string): readonly SiteExampleRow[] {
  const list = selectPricesInEffect(LIST_PRICES, day);
  return EXAMPLES.map((example) => ({
    ...example,
    total: formatCents(priceRequest(list, { ...EXAMPLE_OPTIONS, pageCount: example.pages, branding: example.unbranded ? 'unbranded' : 'standard' }).total),
  }));
}

function buildOffers(day: string): Readonly<Record<string, unknown>> {
  const list = selectPricesInEffect(LIST_PRICES, day);
  return {
    '@type': 'Product',
    name: 'paperfulpost wet signature API',
    url: `${SITE_ORIGIN}/pricing/`,
    offers: {
      '@type': 'Offer',
      priceCurrency: 'USD',
      price: ((list.get('minimum') ?? 0) / 100).toFixed(2),
      priceSpecification: { '@type': 'UnitPriceSpecification', priceCurrency: 'USD', price: ((list.get('pages') ?? 0) / 100).toFixed(2), unitText: 'page' },
    },
  };
}

const ENTERPRISE_OPTIONS: readonly CopyKey[] = [
  'COPY_SITE_ENTERPRISE_MULTI_PAGE',
  'COPY_SITE_ENTERPRISE_CAPACITY',
  'COPY_SITE_ENTERPRISE_SPARSE',
  'COPY_SITE_ENTERPRISE_SIGNER_EMAIL',
  'COPY_SITE_ENTERPRISE_BOX',
  'COPY_SITE_ENTERPRISE_SLA',
  'COPY_SITE_ENTERPRISE_STATIC_IPS',
  'COPY_SITE_ENTERPRISE_PREPAID_POSTAGE',
  'COPY_SITE_ENTERPRISE_INVOICING',
];

function listUseCasePages(): readonly SitePage[] {
  return [
    {
      path: '/use-cases/hiring/', titleKey: 'COPY_SITE_HIRING_TITLE', descriptionKey: 'COPY_SITE_HIRING_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_HIRING_HEADING', bodyKey: 'COPY_SITE_HIRING_LEAD', actions: [READ_DOCS, SEE_PRICING] },
        { kind: 'prose', headingKey: 'COPY_SITE_HIRING_PROBLEM_HEADING', bodyKeys: ['COPY_SITE_HIRING_PROBLEM_BODY'] },
        { kind: 'prose', headingKey: 'COPY_SITE_HIRING_FIT_HEADING', bodyKeys: ['COPY_SITE_HIRING_FIT_BODY'] },
        { kind: 'call', headingKey: 'COPY_SITE_CALL_HEADING', bodyKey: 'COPY_SITE_CALL_BODY', actions: [READ_DOCS] },
      ],
    },
    {
      path: '/use-cases/immigration/', titleKey: 'COPY_SITE_IMMIGRATION_TITLE', descriptionKey: 'COPY_SITE_IMMIGRATION_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_IMMIGRATION_HEADING', bodyKey: 'COPY_SITE_IMMIGRATION_LEAD', actions: [READ_DOCS, SEE_PRICING] },
        { kind: 'prose', headingKey: 'COPY_SITE_IMMIGRATION_PROBLEM_HEADING', bodyKeys: ['COPY_SITE_IMMIGRATION_PROBLEM_BODY'] },
        { kind: 'prose', headingKey: 'COPY_SITE_IMMIGRATION_FIT_HEADING', bodyKeys: ['COPY_SITE_IMMIGRATION_FIT_BODY'] },
        { kind: 'call', headingKey: 'COPY_SITE_CALL_HEADING', bodyKey: 'COPY_SITE_CALL_BODY', actions: [READ_DOCS] },
      ],
    },
    {
      path: '/use-cases/agent-checkpoints/', titleKey: 'COPY_SITE_CHECKPOINTS_TITLE', descriptionKey: 'COPY_SITE_CHECKPOINTS_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_CHECKPOINTS_HEADING', bodyKey: 'COPY_SITE_CHECKPOINTS_LEAD', actions: [READ_DOCS, SEE_PRICING] },
        { kind: 'prose', headingKey: 'COPY_SITE_CHECKPOINTS_PROBLEM_HEADING', bodyKeys: ['COPY_SITE_CHECKPOINTS_PROBLEM_BODY'] },
        { kind: 'code', headingKey: 'COPY_SITE_CHECKPOINTS_CODE_HEADING', bodyKey: 'COPY_SITE_CHECKPOINTS_CODE_BODY', samples: [CREATE_TS, WEBHOOK_TS] },
        { kind: 'call', headingKey: 'COPY_SITE_CALL_HEADING', bodyKey: 'COPY_SITE_CALL_BODY', actions: [READ_DOCS] },
      ],
    },
  ];
}

// A preview prints a visible blank for each fact still unknown.
function legalValues(legal: LegalFacts): Readonly<Record<string, string>> {
  return { effective: legal.effectiveDate ?? '[EFFECTIVE DATE]', address: legal.mailingAddress ?? '[MAILING ADDRESS]' };
}

// Every page, priced as of `day` (an ISO date; the build passes today).
export function listSitePages(day: string, legal: LegalFacts): readonly SitePage[] {
  const values = legalValues(legal);
  return [
    {
      path: '/', titleKey: 'COPY_SITE_HOME_TITLE', descriptionKey: 'COPY_SITE_HOME_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_HOME_HEADING', bodyKey: 'COPY_SITE_HOME_LEAD', actions: [READ_DOCS, SEE_PRICING], samples: [APPLY_TS, CREATE_CURL, CREATE_PYTHON] },
        REQUEST_STATES,
        { kind: 'cards', headingKey: 'COPY_SITE_USE_CASES_HEADING', cards: [
          { titleKey: 'COPY_SITE_HIRING_TITLE', bodyKey: 'COPY_SITE_HIRING_CARD', href: '/use-cases/hiring/' },
          { titleKey: 'COPY_SITE_IMMIGRATION_TITLE', bodyKey: 'COPY_SITE_IMMIGRATION_CARD', href: '/use-cases/immigration/' },
          { titleKey: 'COPY_SITE_CHECKPOINTS_TITLE', bodyKey: 'COPY_SITE_CHECKPOINTS_CARD', href: '/use-cases/agent-checkpoints/' },
        ] },
        { kind: 'code', headingKey: 'COPY_SITE_HOME_CODE_HEADING', bodyKey: 'COPY_SITE_HOME_CODE_BODY', samples: [CREATE_TS, WEBHOOK_TS, MCP_CONFIG] },
        { kind: 'call', headingKey: 'COPY_SITE_CALL_HEADING', bodyKey: 'COPY_SITE_CALL_BODY', actions: [READ_DOCS, SEE_PRICING] },
      ],
    },
    {
      path: '/product/', titleKey: 'COPY_SITE_PRODUCT_TITLE', descriptionKey: 'COPY_SITE_PRODUCT_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_PRODUCT_HEADING', bodyKey: 'COPY_SITE_PRODUCT_LEAD', actions: [READ_DOCS, SEE_PRICING] },
        { kind: 'steps', headingKey: 'COPY_SITE_STEPS_HEADING', steps: [
          { titleKey: 'COPY_SITE_STEP_CREATE', bodyKey: 'COPY_SITE_STEP_CREATE_DETAIL' },
          { titleKey: 'COPY_SITE_STEP_SIGN', bodyKey: 'COPY_SITE_STEP_SIGN_DETAIL' },
          { titleKey: 'COPY_SITE_STEP_RETURN', bodyKey: 'COPY_SITE_STEP_RETURN_DETAIL' },
          { titleKey: 'COPY_SITE_STEP_WEBHOOK', bodyKey: 'COPY_SITE_STEP_WEBHOOK_DETAIL' },
        ] },
        { kind: 'cards', headingKey: 'COPY_SITE_ADD_ONS_HEADING', cards: [
          { titleKey: 'COPY_SITE_PRICE_ATTESTATION', bodyKey: 'COPY_SITE_ATTESTATION_BODY' },
          { titleKey: 'COPY_SITE_PRICE_UNBRANDED', bodyKey: 'COPY_SITE_UNBRANDED_BODY' },
          { titleKey: 'COPY_SITE_PRICE_OUTBOUND_MAIL', bodyKey: 'COPY_SITE_OUTBOUND_MAIL_BODY' },
          { titleKey: 'COPY_SITE_HOLD_TITLE', bodyKey: 'COPY_SITE_HOLD_BODY' },
        ] },
        { kind: 'cards', headingKey: 'COPY_SITE_TOOLS_HEADING', cards: [
          { titleKey: 'COPY_SITE_TOOL_WEBHOOKS', bodyKey: 'COPY_SITE_TOOL_WEBHOOKS_BODY', href: '/docs/guides/webhooks' },
          { titleKey: 'COPY_SITE_TOOL_SDKS', bodyKey: 'COPY_SITE_TOOL_SDKS_BODY', href: '/docs/guides/sdks' },
          { titleKey: 'COPY_SITE_TOOL_CLI', bodyKey: 'COPY_SITE_TOOL_CLI_BODY', href: '/docs/guides/cli' },
          { titleKey: 'COPY_SITE_TOOL_MCP', bodyKey: 'COPY_SITE_TOOL_MCP_BODY', href: '/docs/guides/mcp' },
          { titleKey: 'COPY_SITE_TOOL_TEST_MODE', bodyKey: 'COPY_SITE_TOOL_TEST_MODE_BODY', href: '/docs/quickstart' },
          { titleKey: 'COPY_SITE_TOOL_EMBED', bodyKey: 'COPY_SITE_TOOL_EMBED_BODY', href: '/docs/guides/sdks' },
        ] },
        { kind: 'call', headingKey: 'COPY_SITE_CALL_HEADING', bodyKey: 'COPY_SITE_CALL_BODY', actions: [READ_DOCS, SEE_PRICING] },
      ],
    },
    {
      path: '/use-cases/', titleKey: 'COPY_SITE_USE_CASES_TITLE', descriptionKey: 'COPY_SITE_USE_CASES_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_USE_CASES_HEADING', bodyKey: 'COPY_SITE_USE_CASES_LEAD', actions: [READ_DOCS] },
        { kind: 'cards', headingKey: 'COPY_SITE_USE_CASES_LIST_HEADING', cards: [
          { titleKey: 'COPY_SITE_HIRING_TITLE', bodyKey: 'COPY_SITE_HIRING_CARD', href: '/use-cases/hiring/' },
          { titleKey: 'COPY_SITE_IMMIGRATION_TITLE', bodyKey: 'COPY_SITE_IMMIGRATION_CARD', href: '/use-cases/immigration/' },
          { titleKey: 'COPY_SITE_CHECKPOINTS_TITLE', bodyKey: 'COPY_SITE_CHECKPOINTS_CARD', href: '/use-cases/agent-checkpoints/' },
        ] },
      ],
    },
    ...listUseCasePages(),
    {
      path: '/agents/', titleKey: 'COPY_SITE_AGENTS_TITLE', descriptionKey: 'COPY_SITE_AGENTS_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_AGENTS_HEADING', bodyKey: 'COPY_SITE_AGENTS_LEAD', actions: [{ labelKey: 'COPY_SITE_LINK_LLMS_TXT', href: '/docs/llms.txt', tone: 'primary' }, READ_DOCS] },
        { kind: 'list', headingKey: 'COPY_SITE_AGENTS_READ_HEADING', itemKeys: ['COPY_SITE_AGENTS_FACT_LLMS', 'COPY_SITE_AGENTS_FACT_TWINS', 'COPY_SITE_AGENTS_FACT_ACCEPT', 'COPY_SITE_AGENTS_FACT_TEST_MODE'] },
        { kind: 'code', headingKey: 'COPY_SITE_AGENTS_MCP_HEADING', bodyKey: 'COPY_SITE_AGENTS_MCP_BODY', samples: [MCP_CONFIG] },
        { kind: 'code', headingKey: 'COPY_SITE_AGENTS_SNIPPET_HEADING', bodyKey: 'COPY_SITE_AGENTS_SNIPPET_BODY', samples: [AGENTS_SNIPPET] },
      ],
    },
    {
      path: '/pricing/', titleKey: 'COPY_SITE_PRICING_TITLE', descriptionKey: 'COPY_SITE_PRICING_DESCRIPTION', structuredData: buildOffers(day),
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_PRICING_HEADING', bodyKey: 'COPY_SITE_PRICING_LEAD', actions: [READ_DOCS] },
        { kind: 'prices', headingKey: 'COPY_SITE_PRICING_BASE_HEADING', rows: buildPriceRows(['pages', 'minimum', 'creation_fee'], day), noteKey: 'COPY_SITE_PRICING_BASE_NOTE' },
        { kind: 'examples', headingKey: 'COPY_SITE_PRICING_EXAMPLES_HEADING', rows: buildExamples(day) },
        { kind: 'prices', headingKey: 'COPY_SITE_ADD_ONS_HEADING', rows: buildPriceRows(['unbranded', 'attestation', 'outbound_mail', 'hold_first_year', 'hold_further_year', 'release'], day), noteKey: 'COPY_SITE_PRICING_ADD_ONS_NOTE' },
        { kind: 'list', headingKey: 'COPY_SITE_ENTERPRISE_HEADING', bodyKey: 'COPY_SITE_PRICING_ENTERPRISE_LINE', itemKeys: ENTERPRISE_OPTIONS, action: { labelKey: 'COPY_SITE_ACTION_ENTERPRISE', href: '/enterprise/', tone: 'secondary' } },
      ],
    },
    {
      path: '/enterprise/', titleKey: 'COPY_SITE_ENTERPRISE_TITLE', descriptionKey: 'COPY_SITE_ENTERPRISE_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_ENTERPRISE_HERO', bodyKey: 'COPY_SITE_ENTERPRISE_LEAD', actions: [CONTACT_SALES] },
        { kind: 'list', headingKey: 'COPY_SITE_ENTERPRISE_HEADING', itemKeys: ENTERPRISE_OPTIONS, action: CONTACT_SALES },
      ],
    },
    {
      path: '/security/', titleKey: 'COPY_SITE_SECURITY_TITLE', descriptionKey: 'COPY_SITE_SECURITY_DESCRIPTION',
      sections: [
        { kind: 'hero', headingKey: 'COPY_SITE_SECURITY_HEADING', bodyKey: 'COPY_SITE_SECURITY_LEAD', actions: [READ_DOCS] },
        { kind: 'list', headingKey: 'COPY_SITE_SECURITY_FACTS_HEADING', itemKeys: ['COPY_SITE_SECURITY_FACT_ENCRYPTION', 'COPY_SITE_SECURITY_FACT_SIGNER_DATA', 'COPY_SITE_SECURITY_FACT_SCANS', 'COPY_SITE_SECURITY_FACT_DELETE'] },
      ],
    },
    { path: '/legal/terms/', titleKey: 'COPY_SITE_TERMS_TITLE', descriptionKey: 'COPY_SITE_TERMS_DESCRIPTION', sections: [{ kind: 'document', headingKey: 'COPY_SITE_TERMS_TITLE', bodyKey: 'COPY_SITE_TERMS_BODY', values }] },
    { path: '/legal/privacy/', titleKey: 'COPY_SITE_PRIVACY_TITLE', descriptionKey: 'COPY_SITE_PRIVACY_DESCRIPTION', sections: [{ kind: 'document', headingKey: 'COPY_SITE_PRIVACY_TITLE', bodyKey: 'COPY_SITE_PRIVACY_BODY', values }] },
    { path: '/legal/dpa/', titleKey: 'COPY_SITE_DPA_TITLE', descriptionKey: 'COPY_SITE_DPA_DESCRIPTION', sections: [{ kind: 'document', headingKey: 'COPY_SITE_DPA_TITLE', bodyKey: 'COPY_SITE_DPA_BODY', values }] },
  ];
}

// The 404 page, rendered like any page but not listed or linked.
export const NOT_FOUND_PAGE: SitePage = {
  path: '/404/', titleKey: 'COPY_SITE_NOT_FOUND_TITLE', descriptionKey: 'COPY_SITE_NOT_FOUND_DESCRIPTION',
  sections: [{ kind: 'hero', headingKey: 'COPY_SITE_NOT_FOUND_TITLE', bodyKey: 'COPY_SITE_NOT_FOUND_BODY', actions: [{ labelKey: 'COPY_SITE_ACTION_HOME', href: '/', tone: 'primary' }, READ_DOCS] }],
};
