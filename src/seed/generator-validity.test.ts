// generators.md: every generator's output is valid for a few hundred
// seeds. Rows must insert under the real constraints and foreign keys.
// One table-driven file keeps the suite fast (one database for all).
import { describe, expect, it } from 'vitest';
import { getTableName, type Table } from 'drizzle-orm';
import { createRng, type Rng } from '@/seed/create-rng';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';
import { seedAccount, seedRequest, seedWebhookEndpoint } from '@/seed/scenarios/scenario-builders';
import { accountsTable, apiKeysTable, embedOriginsTable } from '@/accounts/accounts-schema';
import { generateAccount, generateClosedAccount } from '@/accounts/generate-account';
import { accountFreezesTable } from '@/accounts/accounts-schema';
import { generateAccountFreeze, generateLostDisputeFreeze, generateStaffSuspensionFreeze } from '@/accounts/generate-account-freeze';
import { accountSessionsTable, accountUsersTable, authEmailTokensTable } from '@/auth/auth-schema';
import { generateAccountUser, generateAccountUserWithMFA } from '@/auth/generate-account-user';
import { generateAccountSession, generateRevokedAccountSession } from '@/auth/generate-account-session';
import { generateAuthEmailToken } from '@/auth/generate-auth-email-token';
import { accountBalancesTable, ledgerEntriesTable, spendCountersTable } from '@/billing/billing-schema';
import { generateAccountBalance } from '@/billing/generate-account-balance';
import { generateLedgerEntry } from '@/billing/generate-ledger-entry';
import { generateAuthFailureCounter, generateSpendCounter } from '@/billing/generate-spend-counter';
import { legalAcceptancesTable, legalDocumentsTable } from '@/legal/legal-schema';
import { generateLegalAcceptance } from '@/legal/generate-legal-acceptance';
import { generateLegalDocument } from '@/legal/generate-legal-document';
import { outboundEventsTable } from '@/mail/mail-schema';
import { postalEventsTable } from '@/postal/postal-schema';
import { generatePostalEvent } from '@/postal/generate-postal-event';
import { generateOutboundEvent } from '@/mail/generate-outbound-event';
import { providerEventsTable, topUpsTable } from '@/payments/payments-schema';
import { generatePendingTopUp, generateTopUp } from '@/payments/generate-top-up';
import { accountExportsTable } from '@/account-close/account-close-schema';
import { generateAccountExport, generateFailedAccountExport } from '@/account-close/generate-account-export';
import { generateProviderEvent } from '@/payments/generate-provider-event';
import { taskOutboxTable } from '@/tasks/tasks-schema';
import { generateTaskRow } from '@/tasks/generate-task-row';
import { generateAPIKey, generateRevokedAPIKey } from '@/accounts/generate-api-key';
import { generateEmbedOrigin } from '@/accounts/generate-embed-origin';
import { auditEventsTable } from '@/audit/audit-schema';
import { generateAuditEvent } from '@/audit/generate-audit-event';
import { priceListTable, requestChargesTable } from '@/billing/billing-schema';
import { generatePriceLine } from '@/billing/generate-price-line';
import { generateRequestCharge } from '@/billing/generate-request-charge';
import { eventOutboxTable, eventsTable } from '@/events/events-schema';
import { generateEvent, generateEventWithDeletedSnapshot, generateOutboxRow } from '@/events/generate-event';
import { filesTable } from '@/files/files-schema';
import { generateFile, generateFileWithDeletedData, generateFileWithMetadata } from '@/files/generate-file';
import { idempotencyKeysTable } from '@/idempotency/idempotency-schema';
import { generateBoundIdempotencyClaim, generateIdempotencyKey } from '@/idempotency/generate-idempotency-key';
import { requestLogsTable } from '@/request-logs/request-logs-schema';
import { generateRequestLog } from '@/request-logs/generate-request-log';
import { metadataIndexTable, pageCodesTable, requestsTable, signatureFieldsTable } from '@/requests/requests-schema';
import { generateMetadataIndexEntry } from '@/requests/generate-metadata-index-entry';
import { generatePageCode, generateShrunkPageCode } from '@/requests/generate-page-code';
import { generateClosedRequest, generateRequest, generateRequestIncremental, generateRequestInMail, generateRequestPastRetention, generateRequestWithDeletedData } from '@/requests/generate-request';
import { attestationsTable, intakePagesTable, intakesTable, pickupsTable } from '@/intake/intake-schema';
import { generateAttestation } from '@/intake/generate-attestation';
import {
  generateCheckedIntakePage, generateClosedIntake, generateDisposedIntakePage, generateDuplicateIntakePage, generateIntake, generateIntakePage, generateSplitIntake, generateTestIntakePage, generateUnmatchedIntake,
} from '@/intake/generate-intake';
import { generatePickup } from '@/intake/generate-pickup';
import { generateCheckedSignatureField, generateSignatureField, generateSignatureFieldWithDeletedData } from '@/requests/generate-signature-field';
import { webhookDeliveriesTable, webhookEndpointsTable } from '@/webhooks/webhooks-schema';
import { generateWebhookDelivery } from '@/webhooks/generate-webhook-delivery';
import { generateWebhookEndpoint, generateWebhookEndpointMidRotation, generateWebhookEndpointWithMetadata } from '@/webhooks/generate-webhook-endpoint';
import { generateCustodyEntry } from '@/custody/generate-custody-entry';
import { originalsTable } from '@/originals/originals-schema';
import { generateDestroyedOriginal, generateOriginal, generateOriginalWithRelease, generateReleasedOriginal } from '@/originals/generate-original';
import { platformSettingsTable } from '@/platform-settings/platform-settings-schema';
import { generatePlatformSettings } from '@/platform-settings/generate-platform-settings';
import { staffRolesTable, staffTable } from '@/staff/staff-schema';
import { generateDisabledStaff, generateSignedInStaff, generateStaff } from '@/staff/generate-staff';
import { generateRevokedStaffRole, generateStaffRole } from '@/staff/generate-staff-role';

const app = useTestApp();
const SEEDS = 300;

type Parents = {
  readonly accountID: string; readonly apiKeyID: string; readonly apiKeyHMAC: string; readonly requestID: string;
  readonly endpointID: string; readonly eventID: string; readonly outboxID: string; readonly intakeID: string;
  // An event with no outbox row yet (event_id is unique in the outbox).
  readonly spareEventID: string;
  // A document file no request uses, for an incremental request.
  readonly fileID: string;
  // A second account with no user yet (one user per account).
  readonly userlessAccountID: string;
  readonly userID: string; readonly documentID: string; readonly topUpID: string;
  readonly staffID: string; readonly pickupID: string;
  // Another staff member, to witness a shredding.
  readonly witnessID: string;
};
// singleton: the table holds one row, already seeded, which is removed
// inside the rolled-back transaction first.
type RowGenerator = {
  readonly name: string; readonly table: Table; readonly build: (parents: Parents, rng: Rng) => Record<string, unknown>; readonly singleton?: true;
};

const ROW_GENERATORS: readonly RowGenerator[] = [
  { name: 'generateAccount', table: accountsTable, build: (_p, rng) => generateAccount({}, rng) },
  { name: 'generateAPIKey', table: apiKeysTable, build: (p, rng) => generateAPIKey({ accountID: p.accountID }, rng) },
  { name: 'generateRevokedAPIKey', table: apiKeysTable, build: (p, rng) => generateRevokedAPIKey({ accountID: p.accountID }, rng) },
  { name: 'generateEmbedOrigin', table: embedOriginsTable, build: (p, rng) => generateEmbedOrigin({ accountID: p.accountID }, rng) },
  { name: 'generateRequest', table: requestsTable, build: (p, rng) => generateRequest({ accountID: p.accountID }, rng) },
  { name: 'generateRequestIncremental', table: requestsTable, build: (p, rng) => generateRequestIncremental({ accountID: p.accountID, fileID: p.fileID }, rng) },
  { name: 'generateRequestInMail', table: requestsTable, build: (p, rng) => generateRequestInMail({ accountID: p.accountID }, rng) },
  // Live rows carry the plain city and state.
  { name: 'generateRequest live', table: requestsTable, build: (p, rng) => generateRequest({ accountID: p.accountID, mode: 'live' }, rng) },
  { name: 'generateRequestInMail live', table: requestsTable, build: (p, rng) => generateRequestInMail({ accountID: p.accountID, mode: 'live' }, rng) },
  { name: 'generateRequestWithDeletedData live', table: requestsTable, build: (p, rng) => generateRequestWithDeletedData({ accountID: p.accountID, mode: 'live' }, rng) },
  { name: 'generateIntake', table: intakesTable, build: (_p, rng) => generateIntake({}, rng) },
  // At most one open claim each, so the receiver's intake is the only
  // one claimed in each rolled-back insert.
  { name: 'generateIntake from a pickup', table: intakesTable, build: (p, rng) => generateIntake({ pickupID: p.pickupID, receivedBy: p.staffID }, rng) },
  { name: 'generateSplitIntake', table: intakesTable, build: (p, rng) => generateSplitIntake({ pickupID: p.pickupID, receivedBy: p.staffID }, rng) },
  { name: 'generateUnmatchedIntake', table: intakesTable, build: (p, rng) => generateUnmatchedIntake({ pickupID: p.pickupID, receivedBy: p.staffID }, rng) },
  { name: 'generateClosedIntake', table: intakesTable, build: (_p, rng) => generateClosedIntake({}, rng) },
  { name: 'generateIntakePage', table: intakePagesTable, build: (p, rng) => generateIntakePage({ intakeID: p.intakeID, requestID: p.requestID }, rng) },
  { name: 'generateIntakePage derived', table: intakePagesTable, build: (p, rng) => generateIntakePage({ intakeID: p.intakeID, requestID: p.requestID, derivedScanFileID: p.fileID }, rng) },
  { name: 'generateTestIntakePage', table: intakePagesTable, build: (p, rng) => generateTestIntakePage({ intakeID: p.intakeID, requestID: p.requestID }, rng) },
  { name: 'generateDuplicateIntakePage', table: intakePagesTable, build: (p, rng) => generateDuplicateIntakePage({ intakeID: p.intakeID, requestID: p.requestID }, rng) },
  { name: 'generateCheckedIntakePage', table: intakePagesTable, build: (p, rng) => generateCheckedIntakePage({ intakeID: p.intakeID, requestID: p.requestID, derivedScanFileID: p.fileID, contentCheckedBy: p.staffID }, rng) },
  { name: 'generateDisposedIntakePage', table: intakePagesTable, build: (p, rng) => generateDisposedIntakePage({ intakeID: p.intakeID, requestID: p.requestID }, rng) },
  { name: 'generateAttestation', table: attestationsTable, build: (p, rng) => generateAttestation({ accountID: p.accountID, requestID: p.requestID, intakeID: p.intakeID, staffID: p.staffID }, rng) },
  { name: 'generatePickup', table: pickupsTable, build: (p, rng) => generatePickup({ staffID: p.staffID }, rng) },
  { name: 'generateRequestWithDeletedData', table: requestsTable, build: (p, rng) => generateRequestWithDeletedData({ accountID: p.accountID }, rng) },
  { name: 'generateRequestPastRetention', table: requestsTable, build: (p, rng) => generateRequestPastRetention({ accountID: p.accountID }, rng) },
  { name: 'generateSignatureField', table: signatureFieldsTable, build: (p, rng) => generateSignatureField({ accountID: p.accountID, requestID: p.requestID, position: 2 }, rng) },
  { name: 'generateSignatureFieldWithDeletedData', table: signatureFieldsTable, build: (p, rng) => generateSignatureFieldWithDeletedData({ accountID: p.accountID, requestID: p.requestID, position: 2 }, rng) },
  { name: 'generateCheckedSignatureField', table: signatureFieldsTable, build: (p, rng) => generateCheckedSignatureField({ accountID: p.accountID, requestID: p.requestID, position: 2, checkedBy: p.staffID }, rng) },
  { name: 'generateShrunkPageCode', table: pageCodesTable, build: (p, rng) => generateShrunkPageCode({ accountID: p.accountID, requestID: p.requestID, page: 9 }, rng) },
  { name: 'generatePageCode', table: pageCodesTable, build: (p, rng) => generatePageCode({ accountID: p.accountID, requestID: p.requestID, page: 9 }, rng) },
  // The seeded request is a test one; a postal event's mode is its request's.
  { name: 'generatePostalEvent', table: postalEventsTable, build: (p, rng) => generatePostalEvent({ accountID: p.accountID, requestID: p.requestID, mode: 'test' }, rng) },
  { name: 'generateMetadataIndexEntry', table: metadataIndexTable, build: (p, rng) => generateMetadataIndexEntry({ accountID: p.accountID, requestID: p.requestID }, rng) },
  { name: 'generateFile', table: filesTable, build: (p, rng) => generateFile({ accountID: p.accountID }, rng) },
  { name: 'generateFileWithMetadata', table: filesTable, build: (p, rng) => generateFileWithMetadata({ accountID: p.accountID }, rng) },
  { name: 'generateFileWithDeletedData', table: filesTable, build: (p, rng) => generateFileWithDeletedData({ accountID: p.accountID }, rng) },
  { name: 'generateEvent', table: eventsTable, build: (p, rng) => generateEvent({ accountID: p.accountID, requestID: p.requestID }, rng) },
  { name: 'generateEventWithDeletedSnapshot', table: eventsTable, build: (p, rng) => generateEventWithDeletedSnapshot({ accountID: p.accountID, requestID: p.requestID }, rng) },
  { name: 'generateOutboxRow', table: eventOutboxTable, build: (p, rng) => generateOutboxRow({ accountID: p.accountID, eventID: p.spareEventID }, rng) },
  { name: 'generateWebhookEndpoint', table: webhookEndpointsTable, build: (p, rng) => generateWebhookEndpoint({ accountID: p.accountID }, rng) },
  { name: 'generateWebhookEndpointWithMetadata', table: webhookEndpointsTable, build: (p, rng) => generateWebhookEndpointWithMetadata({ accountID: p.accountID }, rng) },
  { name: 'generateWebhookDelivery', table: webhookDeliveriesTable, build: (p, rng) => generateWebhookDelivery({ accountID: p.accountID, outboxID: p.outboxID, endpointID: p.endpointID, eventID: p.eventID }, rng) },
  { name: 'generateIdempotencyKey', table: idempotencyKeysTable, build: (p, rng) => generateIdempotencyKey({ accountID: p.accountID }, rng) },
  { name: 'generateBoundIdempotencyClaim', table: idempotencyKeysTable, build: (p, rng) => generateBoundIdempotencyClaim({ accountID: p.accountID }, rng) },
  { name: 'generateAuditEvent', table: auditEventsTable, build: (_p, rng) => generateAuditEvent({}, rng) },
  { name: 'generatePriceLine', table: priceListTable, build: (_p, rng) => generatePriceLine({}, rng) },
  { name: 'generateRequestCharge', table: requestChargesTable, build: (p, rng) => generateRequestCharge({ accountID: p.accountID, requestID: p.requestID, line: 'attestation' }, rng) },
  { name: 'generatePlatformSettings', table: platformSettingsTable, build: (_p, rng) => generatePlatformSettings({}, rng), singleton: true },
  { name: 'generateRequestLog', table: requestLogsTable, build: (p, rng) => generateRequestLog({ accountID: p.accountID, apiKeyID: p.apiKeyID }, rng) },
  { name: 'generateClosedAccount', table: accountsTable, build: (_p, rng) => generateClosedAccount({}, rng) },
  { name: 'generateAccountFreeze', table: accountFreezesTable, build: (p, rng) => generateAccountFreeze({ accountID: p.accountID }, rng) },
  { name: 'generateLostDisputeFreeze', table: accountFreezesTable, build: (p, rng) => generateLostDisputeFreeze({ accountID: p.accountID }, rng) },
  { name: 'generateStaffSuspensionFreeze', table: accountFreezesTable, build: (p, rng) => generateStaffSuspensionFreeze({ accountID: p.accountID }, rng) },
  { name: 'generateAccountUser', table: accountUsersTable, build: (p, rng) => generateAccountUser({ accountID: p.userlessAccountID }, rng) },
  { name: 'generateAccountUserWithMFA', table: accountUsersTable, build: (p, rng) => generateAccountUserWithMFA({ accountID: p.userlessAccountID }, rng) },
  { name: 'generateAccountSession', table: accountSessionsTable, build: (p, rng) => generateAccountSession({ accountID: p.accountID, userID: p.userID }, rng) },
  { name: 'generateRevokedAccountSession', table: accountSessionsTable, build: (p, rng) => generateRevokedAccountSession({ accountID: p.accountID, userID: p.userID }, rng) },
  { name: 'generateAuthEmailToken', table: authEmailTokensTable, build: (p, rng) => generateAuthEmailToken({ userID: p.userID }, rng) },
  { name: 'generateLegalDocument', table: legalDocumentsTable, build: (_p, rng) => generateLegalDocument({}, rng) },
  { name: 'generateLegalAcceptance', table: legalAcceptancesTable, build: (p, rng) => generateLegalAcceptance({ accountID: p.accountID, userID: p.userID, documentID: p.documentID }, rng) },
  { name: 'generateLedgerEntry', table: ledgerEntriesTable, build: (p, rng) => generateLedgerEntry({ accountID: p.accountID }, rng) },
  { name: 'generateLedgerEntry top_up', table: ledgerEntriesTable, build: (p, rng) => generateLedgerEntry({ accountID: p.accountID, kind: 'top_up', cents: 2500, topUpID: p.topUpID }, rng) },
  { name: 'generateLedgerEntry request', table: ledgerEntriesTable, build: (p, rng) => generateLedgerEntry({ accountID: p.accountID, requestID: p.requestID }, rng) },
  { name: 'generateAccountBalance', table: accountBalancesTable, build: (p, rng) => generateAccountBalance({ accountID: p.accountID }, rng) },
  { name: 'generateAccountBalance live', table: accountBalancesTable, build: (p, rng) => generateAccountBalance({ accountID: p.accountID, mode: 'live' }, rng) },
  { name: 'generateSpendCounter', table: spendCountersTable, build: (_p, rng) => generateSpendCounter({}, rng) },
  { name: 'generateSpendCounter account', table: spendCountersTable, build: (p, rng) => generateSpendCounter({ accountID: p.accountID }, rng) },
  { name: 'generateAuthFailureCounter', table: spendCountersTable, build: (p, rng) => generateAuthFailureCounter({ accountID: p.accountID }, rng) },
  { name: 'generateTopUp', table: topUpsTable, build: (p, rng) => generateTopUp({ accountID: p.accountID }, rng) },
  { name: 'generateTopUp close refund pending', table: topUpsTable, build: (p, rng) => generateTopUp({ accountID: p.accountID, amountCents: 10000, closeRefundCents: 9000, closeFeeCents: 320 }, rng) },
  { name: 'generateAccountExport', table: accountExportsTable, build: (p, rng) => generateAccountExport({ accountID: p.accountID }, rng) },
  { name: 'generateFailedAccountExport', table: accountExportsTable, build: (p, rng) => generateFailedAccountExport({ accountID: p.accountID }, rng) },
  { name: 'generatePendingTopUp', table: topUpsTable, build: (p, rng) => generatePendingTopUp({ accountID: p.accountID }, rng) },
  { name: 'generateProviderEvent', table: providerEventsTable, build: (_p, rng) => generateProviderEvent({}, rng) },
  { name: 'generateOutboundEvent', table: outboundEventsTable, build: (p, rng) => generateOutboundEvent({ accountID: p.accountID, requestID: p.requestID }, rng) },
  { name: 'generateTaskRow', table: taskOutboxTable, build: (p, rng) => generateTaskRow({ accountID: p.accountID }, rng) },
  { name: 'generateTaskRow send_letter', table: taskOutboxTable, build: (p, rng) => generateTaskRow({ accountID: p.accountID, requestID: p.requestID }, rng) },
  { name: 'generateStaff', table: staffTable, build: (_p, rng) => generateStaff({}, rng) },
  { name: 'generateSignedInStaff', table: staffTable, build: (_p, rng) => generateSignedInStaff({}, rng) },
  { name: 'generateDisabledStaff', table: staffTable, build: (_p, rng) => generateDisabledStaff({}, rng) },
  { name: 'generateStaffRole', table: staffRolesTable, build: (p, rng) => generateStaffRole({ staffID: p.staffID }, rng) },
  { name: 'generateStaffRole granted by staff', table: staffRolesTable, build: (p, rng) => generateStaffRole({ staffID: p.staffID, grantedBy: p.staffID }, rng) },
  { name: 'generateRevokedStaffRole', table: staffRolesTable, build: (p, rng) => generateRevokedStaffRole({ staffID: p.staffID }, rng) },
  { name: 'generateClosedRequest', table: requestsTable, build: (p, rng) => generateClosedRequest({ accountID: p.accountID }, rng) },
  { name: 'generateOriginal', table: originalsTable, build: (p, rng) => generateOriginal({ accountID: p.accountID, requestID: p.requestID, filedBy: p.staffID }, rng) },
  { name: 'generateDestroyedOriginal', table: originalsTable, build: (p, rng) => generateDestroyedOriginal({ accountID: p.accountID, requestID: p.requestID, filedBy: p.staffID, witnessID: p.witnessID }, rng) },
  { name: 'generateOriginalWithRelease', table: originalsTable, build: (p, rng) => generateOriginalWithRelease({ accountID: p.accountID, requestID: p.requestID, filedBy: p.staffID }, rng) },
  { name: 'generateReleasedOriginal', table: originalsTable, build: (p, rng) => generateReleasedOriginal({ accountID: p.accountID, requestID: p.requestID, filedBy: p.staffID }, rng) },
  { name: 'generateWebhookEndpointMidRotation', table: webhookEndpointsTable, build: (p, rng) => generateWebhookEndpointMidRotation({ accountID: p.accountID }, rng) },
];

async function arrangeParents(): Promise<Parents> {
  // A seed outside 1..SEEDS so parent IDs never equal a generated row's.
  const context = startScenario(app, 1_000_003);
  const account = await seedAccount(context);
  const request = await seedRequest(context, account, { status: 'awaiting_signer' });
  const endpoint = await seedWebhookEndpoint(context, { accountID: account.accountID, mode: 'test' });
  const event = generateEvent({ accountID: account.accountID, requestID: request.requestID }, context.rng);
  await insertGeneratedRow(context.sql, eventsTable, event);
  const outbox = generateOutboxRow({ accountID: account.accountID, eventID: event.id }, context.rng);
  await insertGeneratedRow(context.sql, eventOutboxTable, outbox);
  const spare = generateEvent({ accountID: account.accountID, requestID: request.requestID }, context.rng);
  await insertGeneratedRow(context.sql, eventsTable, spare);
  const intake = generateIntake({}, context.rng);
  await insertGeneratedRow(context.sql, intakesTable, intake);
  const file = generateFile({ accountID: account.accountID, purpose: 'document' }, context.rng);
  await insertGeneratedRow(context.sql, filesTable, file);
  const userless = await seedAccount(context);
  const user = generateAccountUser({ accountID: account.accountID }, context.rng);
  await insertGeneratedRow(context.sql, accountUsersTable, user);
  const document = generateLegalDocument({}, context.rng);
  await insertGeneratedRow(context.sql, legalDocumentsTable, document);
  const topUp = generateTopUp({ accountID: account.accountID }, context.rng);
  await insertGeneratedRow(context.sql, topUpsTable, topUp);
  const staff = generateSignedInStaff({}, context.rng);
  await insertGeneratedRow(context.sql, staffTable, staff);
  const pickup = generatePickup({ staffID: staff.id }, context.rng);
  await insertGeneratedRow(context.sql, pickupsTable, pickup);
  const witness = generateSignedInStaff({}, context.rng);
  await insertGeneratedRow(context.sql, staffTable, witness);
  return {
    staffID: staff.id, pickupID: pickup.id, witnessID: witness.id,
    userlessAccountID: userless.accountID, userID: user.id, documentID: document.id, topUpID: topUp.id,
    accountID: account.accountID, apiKeyID: account.testKey.id, apiKeyHMAC: account.testKey.hmac, requestID: request.requestID,
    endpointID: endpoint.endpointID, eventID: event.id, outboxID: outbox.id, spareEventID: spare.id, intakeID: intake.id, fileID: file.id,
  };
}

// Each row is inserted alone and rolled back, so seeds never collide on
// unique keys and every row meets the constraints on its own.
async function firstInvalidSeed(generator: RowGenerator, parents: Parents): Promise<string | null> {
  await app.sql('begin');
  try {
    if (generator.singleton === true) await app.sql(`delete from "${getTableName(generator.table)}"`);
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      await app.sql('savepoint generated_row');
      try {
        await insertGeneratedRow(app.sql, generator.table, generator.build(parents, createRng(seed)));
      } catch (error) {
        return `seed ${String(seed)}: ${error instanceof Error ? error.message : String(error)}`;
      }
      await app.sql('rollback to savepoint generated_row');
    }
    return null;
  } finally {
    await app.sql('rollback');
  }
}

describe('generators', () => {
  it(`insert valid rows for ${String(SEEDS)} seeds each`, async () => {
    const parents = await arrangeParents();
    const failures: string[] = [];
    for (const generator of ROW_GENERATORS) {
      const failure = await firstInvalidSeed(generator, parents);
      if (failure !== null) failures.push(`${generator.name} ${failure}`);
    }
    expect(failures).toEqual([]);
  }, 120_000);

  it(`make custody entries custody_append accepts for ${String(SEEDS)} seeds`, async () => {
    const parents = await arrangeParents();
    const refused: string[] = [];
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const entry = generateCustodyEntry({}, createRng(seed));
      const outcome = await app.callAs({
        role: 'pfp_app', apiKeyHMAC: parents.apiKeyHMAC, text: 'select custody_append($1, $2, $3::jsonb)',
        params: [parents.requestID, entry.type, JSON.stringify(entry.body)],
      });
      if (outcome.code !== null) refused.push(`seed ${String(seed)}: ${outcome.code}`);
    }
    expect(refused).toEqual([]);
  }, 60_000);
});
