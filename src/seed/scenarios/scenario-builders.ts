// Arranges state directly as the database owner (tests and local seed
// only), with real vault keys and real HMACs, so the app can open and
// resolve what is seeded. Behavior under test always goes through the app.
import { API_KEY_PREFIXES, type Mode } from '@/accounts/accounts-shared';
import { accountsTable, apiKeysTable, embedOriginsTable } from '@/accounts/accounts-schema';
import { generateAccount } from '@/accounts/generate-account';
import { generateAPIKey } from '@/accounts/generate-api-key';
import { priceListTable, requestChargesTable } from '@/billing/billing-schema';
import { generatePriceLine, TEST_PRICE_LINES } from '@/billing/generate-price-line';
import { generateRequestCharge } from '@/billing/generate-request-charge';
import { sealEventSnapshot } from '@/events/events-contract';
import { eventOutboxTable, eventsTable } from '@/events/events-schema';
import { generateEvent, generateOutboxRow } from '@/events/generate-event';
import { metadataIndexTable, pageCodesTable, requestsTable, signatureFieldsTable } from '@/requests/requests-schema';
import { generateMetadataIndexEntry } from '@/requests/generate-metadata-index-entry';
import { generatePageCode } from '@/requests/generate-page-code';
import { generateRequest, type RequestRow } from '@/requests/generate-request';
import { generateSignatureField } from '@/requests/generate-signature-field';
import type { RequestStatus } from '@/requests/requests-shared';
import { createRng, type Rng } from '@/seed/create-rng';
import { pickFakeAddress, pickFakeName } from '@/seed/fake-people';
import { generateOpaqueText, generateTypedID } from '@/seed/generate-random-text';
import { insertGeneratedRow, type OwnerSQL } from '@/seed/insert-generated-row';
import type { AccountIndexKey, IndexLabel, SealingContext, VaultClient } from '@/vault/vault-contract';
import { generateWebhookEndpoint } from '@/webhooks/generate-webhook-endpoint';
import { webhookEndpointsTable } from '@/webhooks/webhooks-schema';
import { DAY } from '@/clock/clock-contract';

// What a scenario needs beyond the database: the vault for keys and sealed
// fields, and the peppers' HMACs (TEST_SECRETS in tests, .dev.vars locally).
export type ScenarioDeps = {
  readonly vault: VaultClient;
  readonly hashAPIKey: (rawKey: string) => Promise<string>;
  readonly hashLinkToken: (token: string) => Promise<string>;
};

export type ScenarioContext = { readonly sql: OwnerSQL; readonly rng: Rng; readonly now: Date; readonly deps: ScenarioDeps };

export function createScenarioContext(sql: OwnerSQL, deps: ScenarioDeps, options: { seed: number; now: Date }): ScenarioContext {
  return { sql, deps, rng: createRng(options.seed), now: options.now };
}

export type SeededKey = { readonly id: string; readonly raw: string; readonly hmac: string; readonly mode: Mode };
export type SeededAccount = { readonly accountID: string; readonly indexKey: AccountIndexKey; readonly testKey: SeededKey };

// Inserts a key row with a real HMAC. Live keys exist only for tests that
// show the database refuses them; no plan A path creates one.
export async function seedAPIKey(context: ScenarioContext, account: { readonly accountID: string }, mode: Mode): Promise<SeededKey> {
  const raw = `${API_KEY_PREFIXES[mode]}${generateOpaqueText(context.rng, 32)}`;
  const hmac = await context.deps.hashAPIKey(raw);
  const row = generateAPIKey({ accountID: account.accountID, mode, keyHMAC: hmac, keyHint: raw.slice(-4), createdAt: context.now }, context.rng);
  await insertGeneratedRow(context.sql, apiKeysTable, row);
  return { id: row.id, raw, hmac, mode };
}

export async function seedAccount(context: ScenarioContext, overrides: { supportContact?: string | null } = {}): Promise<SeededAccount> {
  const accountID = generateTypedID(context.rng, 'acct');
  const { indexKeyWrapped, keyVersion } = await context.deps.vault.createAccountIndexKey(accountID);
  const row = generateAccount({ id: accountID, indexKeyWrapped, indexKeyVersion: keyVersion, closedAt: null, createdAt: context.now, ...overrides }, context.rng);
  await insertGeneratedRow(context.sql, accountsTable, row);
  const testKey = await seedAPIKey(context, { accountID }, 'test');
  return { accountID, indexKey: { accountID, indexKeyWrapped, keyVersion }, testKey };
}

export async function seedEmbedOrigin(context: ScenarioContext, account: { readonly accountID: string; readonly mode: Mode; readonly origin: string }): Promise<void> {
  await insertGeneratedRow(context.sql, embedOriginsTable, { id: context.rng.uuid(), ...account, createdAt: context.now });
}

export async function seedWebhookEndpoint(
  context: ScenarioContext,
  account: { readonly accountID: string; readonly mode: Mode },
): Promise<{ readonly endpointID: string; readonly secret: string }> {
  const endpointID = generateTypedID(context.rng, 'we');
  const issued = await context.deps.vault.issueWebhookSecret({ accountID: account.accountID, mode: account.mode, subjectID: endpointID });
  const row = generateWebhookEndpoint({
    ...account, id: endpointID, secretWrapped: issued.secretWrapped, secretKeyVersion: issued.keyVersion, enabledEvents: ['*'], createdAt: context.now, updatedAt: context.now,
  }, context.rng);
  await insertGeneratedRow(context.sql, webhookEndpointsTable, row);
  return { endpointID, secret: issued.secret };
}

export type SeededRequest = {
  readonly requestID: string;
  readonly mode: Mode;
  readonly context: SealingContext;
  readonly signerToken: string | null;
  // The signer URL's path ID (/signer/{signerLinkID}).
  readonly signerLinkID: string | null;
  readonly pdfToken: string | null;
};

type RequestOptions = {
  readonly status: RequestStatus;
  readonly mode?: Mode;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly overrides?: Partial<RequestRow>;
};

async function sealSignerFields(context: ScenarioContext, sealing: SealingContext, metadata: Readonly<Record<string, string>>) {
  const name = pickFakeName(context.rng);
  const place = pickFakeAddress(context.rng);
  const address = JSON.stringify(place);
  const sealed = await context.deps.vault.sealFields(sealing, { signer_name: name, signer_address: address, metadata: JSON.stringify(metadata) });
  return { sealed, name, address, place };
}

async function computeRequestHMACs(context: ScenarioContext, indexKey: AccountIndexKey, signer: { name: string; address: string; metadata: Readonly<Record<string, string>> }) {
  const metadataLabels: IndexLabel[] = Object.entries(signer.metadata).map(([key, value]) => ['metadata', key, value]);
  const [nameHMAC, addressHMAC, ...metadataHMACs] = await context.deps.vault.computeIndexHMACs(indexKey, [
    ['name', signer.name], ['address', signer.address], ...metadataLabels,
  ]);
  return { nameHMAC: nameHMAC ?? null, addressHMAC: addressHMAC ?? null, metadataHMACs };
}

// Signer and PDF links, only for statuses whose links may be live.
async function issueLinks(context: ScenarioContext, status: RequestStatus) {
  if (!['awaiting_signer', 'processing', 'requires_action'].includes(status)) {
    return {
      tokens: { signerToken: null, signerLinkID: null, pdfToken: null },
      columns: { signerTokenHMAC: null, signerLinkHMAC: null, pdfTokenHMAC: null, linksIssuedAt: null },
    };
  }
  const signerToken = generateOpaqueText(context.rng);
  const pdfToken = generateOpaqueText(context.rng);
  const signerLinkID = generateOpaqueText(context.rng, 22);
  return {
    tokens: { signerToken, signerLinkID, pdfToken },
    columns: {
      signerTokenHMAC: await context.deps.hashLinkToken(signerToken), signerLinkHMAC: await context.deps.hashLinkToken(signerLinkID),
      pdfTokenHMAC: await context.deps.hashLinkToken(pdfToken), linksIssuedAt: context.now,
    },
  };
}

// A request with every field sealed under its own data key, index HMACs
// under the account's key, one signature field, a page code per page and
// its charges. Links are issued for statuses that allow them.
export async function seedRequest(context: ScenarioContext, account: SeededAccount, options: RequestOptions): Promise<SeededRequest> {
  const mode = options.mode ?? 'test';
  const requestID = generateTypedID(context.rng, 'sr');
  const subject = { accountID: account.accountID, mode, subjectID: requestID };
  const sealing: SealingContext = { ...subject, ...(await context.deps.vault.createDataKey(subject)) };
  const metadata = options.metadata ?? { caller_ref: `ref-${String(context.rng.integer(1000, 9999))}` };
  const signer = await sealSignerFields(context, sealing, metadata);
  const hmacs = await computeRequestHMACs(context, account.indexKey, { ...signer, metadata });
  const links = await issueLinks(context, options.status);
  const row = generateRequest({
    id: requestID, accountID: account.accountID, mode, status: options.status, pageCount: 3,
    dataKeyWrapped: sealing.dataKeyWrapped, keyVersion: sealing.keyVersion,
    signerNameSealed: signer.sealed['signer_name'] ?? null, signerAddressSealed: signer.sealed['signer_address'] ?? null,
    metadataSealed: signer.sealed['metadata'] ?? null, nameHMAC: hmacs.nameHMAC, addressHMAC: hmacs.addressHMAC,
    // The sealed address's city and state in plain, as a live create keeps
    // them (plan 0003).
    signerCity: mode === 'live' ? signer.place.city : null, signerState: mode === 'live' ? signer.place.state : null,
    ...links.columns,
    createdAt: context.now, updatedAt: context.now, expiresAt: new Date(context.now.getTime() + 60 * DAY),
    ...options.overrides,
  }, context.rng);
  await insertGeneratedRow(context.sql, requestsTable, row);
  await seedRequestChildren(context, { requestID, accountID: account.accountID, mode }, hmacs.metadataHMACs);
  await seedRequestCharges(context, { requestID, accountID: account.accountID, mode }, row);
  return { requestID, mode, context: sealing, ...links.tokens };
}

async function seedRequestChildren(context: ScenarioContext, parent: { requestID: string; accountID: string; mode: Mode }, metadataHMACs: readonly string[]) {
  for (const entryHMAC of metadataHMACs) {
    await insertGeneratedRow(context.sql, metadataIndexTable, generateMetadataIndexEntry({ ...parent, entryHMAC }, context.rng));
  }
  await insertGeneratedRow(context.sql, signatureFieldsTable, generateSignatureField({ ...parent, source: 'appended', page: 3, position: 1 }, context.rng));
  for (let page = 1; page <= 3; page += 1) {
    const codeHMAC = await context.deps.hashLinkToken(generateOpaqueText(context.rng, 26));
    await insertGeneratedRow(context.sql, pageCodesTable, generatePageCode({ ...parent, page, codeHMAC, createdAt: context.now }, context.rng));
  }
}

type SeededChargeState = 'refundable' | 'settled' | 'refunded';

// The states the shared transition leaves at the seeded status (plan
// 0004): open requests keep both lines refundable; a return settles both;
// a cancel or expiry refunds pages and settles the fee on a caller end.
function pickSeededChargeStates(request: Pick<RequestRow, 'status' | 'statusDetail'>): { pages: SeededChargeState; fee: SeededChargeState } {
  switch (request.status) {
    case 'awaiting_signer':
    case 'requires_action':
      return { pages: 'refundable', fee: 'refundable' };
    case 'processing':
    case 'completed':
      return { pages: 'settled', fee: 'settled' };
    case 'expired':
      return { pages: 'refunded', fee: 'settled' };
    case 'canceled':
      return { pages: 'refunded', fee: request.statusDetail === 'by_caller' || request.statusDetail === 'account_closed' ? 'settled' : 'refunded' };
  }
}

// The charges a 3 page standard create makes at the test prices: pages
// and the creation fee carved out of it (generate-request-charge.ts).
async function seedRequestCharges(context: ScenarioContext, parent: { requestID: string; accountID: string; mode: Mode }, request: Pick<RequestRow, 'status' | 'statusDetail'>) {
  const states = pickSeededChargeStates(request);
  for (const [line, state] of [['creation_fee', states.fee], ['pages', states.pages]] as const) {
    await insertGeneratedRow(context.sql, requestChargesTable, generateRequestCharge({
      ...parent, line, ...(line === 'pages' ? { quantity: 3 } : {}), state, settledAt: state === 'settled' ? context.now : null,
      refundedAt: state === 'refunded' ? context.now : null, createdAt: context.now,
    }, context.rng));
  }
}

// The pricing thread's test numbers (generate-price-line.ts), in effect
// from a year before now.
export async function seedPriceList(context: ScenarioContext): Promise<void> {
  for (const line of TEST_PRICE_LINES) {
    await insertGeneratedRow(context.sql, priceListTable, generatePriceLine({
      line: line.line, cents: line.cents, effectiveFrom: new Date(context.now.getTime() - 365 * DAY),
    }, context.rng));
  }
}

// An event about a seeded request, its snapshot sealed under the request's
// key the way recordEvent seals one.
export async function seedEvent(context: ScenarioContext, request: SeededRequest, account: { readonly accountID: string }): Promise<{ readonly eventID: string }> {
  const row = generateEvent({ accountID: account.accountID, requestID: request.requestID, mode: request.mode, createdAt: context.now }, context.rng);
  const snapshotSealed = await sealEventSnapshot(context.deps.vault, request.context, { eventID: row.id, snapshot: { id: request.requestID, object: 'signature_request' } });
  await insertGeneratedRow(context.sql, eventsTable, { ...row, snapshotSealed });
  // Every event has its outbox row (recordEvent writes both); this one was
  // dispatched long ago.
  await insertGeneratedRow(context.sql, eventOutboxTable, generateOutboxRow({
    accountID: account.accountID, mode: request.mode, eventID: row.id, createdAt: context.now, enqueuedAt: context.now, dispatchedAt: context.now,
  }, context.rng));
  return { eventID: row.id };
}
