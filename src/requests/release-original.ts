// Releasing a held original by tracked mail, in two steps. A key or a
// session asks (POST /v1/signature_requests/{id}/release_original) with a
// US address: a live address is checked with the carrier first, within the
// verification budget and only once the balance covers the release, then
// sealed under the request's key as a pending release. Nothing is mailed
// until the account user confirms it in the dashboard within 10 minutes of
// re-entering their password (or authenticator code, with MFA on): the
// database function refuses otherwise, so a leaked key alone never sends
// the paper anywhere. Confirming charges the release fee and its postage,
// which settle when staff mail it.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { chargeAccount, checkBalanceCovers, priceRelease, readAvailableBalance, readPriceList, takeSpendSlot } from '@/billing/billing-contract';
import { createPublicID } from '@/crypto/crypto-contract';
import { queryRows } from '@/database/database-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import type { BindClaim } from '@/idempotency/idempotency-contract';
import { verifyAddress, type PostalAddress } from '@/mail/mail-contract';
import { signReceiptAddendum } from '@/receipts/receipts-contract';
import { readRequestSealing, type TransitionDeps } from '@/requests/requests-contract';
import { releaseAddressViewSchema } from '@/requests/requests-shared';
import { openJSONField, type SealingContext } from '@/vault/vault-contract';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<keyof TransitionDeps | 'queue' | 'verifyAddress' | 'alertOperator'>;

// The test address USPS "cannot deliver" to, as at create.
const UNDELIVERABLE_TEST_POSTAL_CODE = '00000';

const heldRowSchema = z.object({ status: z.string(), closed: z.boolean() });

// Refuses before any paid check: the original must be in its sleeve, and a
// live balance must cover the release.
async function checkReleasable(scope: Scope, requestID: string): Promise<void> {
  const { mode } = scope.principal;
  await runAccountTransaction(scope, async (tx) => {
    const [raw] = await queryRows(tx, sql`select o.status, r.closed_at is not null as closed from requests r
      left join originals o on o.request_id = r.id where r.id = ${requestID}`);
    if (raw === undefined) throw createAppError('ERR_NOT_FOUND');
    const row = heldRowSchema.safeParse(raw);
    if (!row.success || row.data.status !== 'held' || !row.data.closed) throw createAppError('ERR_ORIGINAL_NOT_HELD');
    checkBalanceCovers(await readAvailableBalance(tx), { mode, price: priceRelease(await readPriceList(tx)) });
  });
}

async function checkAddress(scope: Scope, to: PostalAddress): Promise<void> {
  const { deps } = scope;
  const { accountID, mode } = scope.principal;
  if (mode === 'test') {
    if (to.postal_code === UNDELIVERABLE_TEST_POSTAL_CODE) throw createParamError('ERR_ADDRESS_UNDELIVERABLE', 'to');
    return;
  }
  await verifyAddress({
    verifier: deps.verifyAddress,
    takeSlot: async () => runAccountTransaction(scope, async (tx) => takeSpendSlot(tx, { kind: 'verification', accountID, mode })),
    alertOperator: deps.alertOperator,
  }, to, 'to');
}

export type ReleaseAsked = { readonly requestID: string; readonly to: PostalAddress };

// Answers the request's sealing, for the saved response.
export async function requestOriginalRelease(scope: Scope, asked: ReleaseAsked, bind: BindClaim): Promise<SealingContext | null> {
  const { requestID, to } = asked;
  await checkReleasable(scope, requestID);
  await checkAddress(scope, to);
  const sealing = await runAccountTransaction(scope, async (tx) => readRequestSealing(tx, requestID));
  if (sealing === null) throw createAppError('ERR_NOT_FOUND');
  const sealed = await scope.deps.vault.sealFields(sealing, { release_address: JSON.stringify(to) });
  const releaseAddress = sealed['release_address'];
  if (releaseAddress === undefined) throw createAppError('ERR_INTERNAL');
  return runAccountTransaction(scope, async (tx) => {
    await bind(tx, requestID);
    await tx.execute(sql`select original_release_create(${requestID}, ${createPublicID('rel')}, ${releaseAddress})`);
    await signReceiptAddendum(tx, scope.deps.vault, { requestID, mode: sealing.mode });
    return sealing;
  });
}

const pendingRowSchema = z.object({ request_id: z.string(), address_sealed: z.string() });

// Where a pending release would go, for the account user to read before
// confirming it. The database function takes a dashboard session only and
// audits the read; the vault opens the address under the request's key.
export async function readPendingReleaseAddress(scope: Scope, releaseID: string): Promise<PostalAddress> {
  const found = await runAccountTransaction(scope, async (tx) => {
    const row = pendingRowSchema.parse((await queryRows(tx, sql`select * from original_release_address(${releaseID})`))[0]);
    return { row, sealing: await readRequestSealing(tx, row.request_id) };
  });
  if (found.sealing === null) throw createAppError('ERR_NOT_FOUND');
  const opened = await openJSONField(scope.deps.vault, found.sealing, { name: 'release_address', sealed: found.row.address_sealed });
  const parsed = releaseAddressViewSchema.shape.address.safeParse(opened);
  if (!parsed.success) throw createAppError('ERR_INTERNAL');
  return parsed.data;
}

const confirmedRowSchema = z.object({ request_id: z.string() });

// The account user's confirmation, from a dashboard session. Answers the
// request it releases.
export async function confirmOriginalRelease(scope: Scope, releaseID: string): Promise<string> {
  const { deps, principal } = scope;
  const done = await runAccountTransaction(scope, async (tx) => {
    const row = confirmedRowSchema.parse((await queryRows(tx, sql`select original_release_confirm(${releaseID}) as request_id`))[0]);
    const requestID = row.request_id;
    const price = priceRelease(await readPriceList(tx));
    const low = await chargeAccount(tx, deps, { owner: { requestID, accountID: principal.accountID, mode: principal.mode, now: deps.clock.now() }, price });
    await signReceiptAddendum(tx, deps.vault, { requestID, mode: principal.mode });
    return { requestID, low };
  });
  if (done.low !== null) await enqueueOutboxRows(deps.queue, [done.low.outboxID]);
  return done.requestID;
}
