// POST /v1/signature_requests/{id}/extend_original: moves a held
// original's hold later, before it ends, charging the further-year price
// for the years begun as a hold_extension line, settled at once since the paper is
// already in its sleeve. The deadline marker for the new end is put before
// the commit; a request with a receipt gets an addendum for the entry.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { chargeAccount, priceHoldExtension, readPriceList, settleCharges } from '@/billing/billing-contract';
import { queryRows } from '@/database/database-contract';
import { putDeadlineMarker } from '@/deadlines/deadlines-contract';
import type { BindClaim } from '@/idempotency/idempotency-contract';
import { signReceiptAddendum } from '@/receipts/receipts-contract';
import { readRequestSealing, type TransitionDeps } from '@/requests/requests-contract';
import type { SealingContext } from '@/vault/vault-contract';
import { runAccountTransaction, type AccountScope } from '@/api-kit/api-context';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';

// What this file reaches besides the database and the clock.
type Scope = AccountScope<keyof TransitionDeps | 'queue' | 'deadlines'>;

const extendedRowSchema = z.object({ hold_until: z.coerce.date() });

export type Extension = { readonly requestID: string; readonly days: number };

// Answers the request's sealing, for the saved response.
export async function extendOriginal(scope: Scope, extension: Extension, bind: BindClaim): Promise<SealingContext | null> {
  const { deps, principal } = scope;
  const { requestID, days } = extension;
  const done = await runAccountTransaction(scope, async (tx) => {
    await bind(tx, requestID);
    const row = extendedRowSchema.parse((await queryRows(tx, sql`select hold_until from original_extend(${requestID}, ${days})`))[0]);
    const now = deps.clock.now();
    const price = priceHoldExtension(await readPriceList(tx), days);
    const low = await chargeAccount(tx, deps, { owner: { requestID, accountID: principal.accountID, mode: principal.mode, now }, price });
    await settleCharges(tx, requestID, 'hold_filed');
    await signReceiptAddendum(tx, deps.vault, { requestID, mode: principal.mode });
    await putDeadlineMarker(deps.deadlines, { dueAt: row.hold_until, granularity: 'hour' }, now);
    return { low, sealing: await readRequestSealing(tx, requestID) };
  });
  if (done.low !== null) await enqueueOutboxRows(deps.queue, [done.low.outboxID]);
  return done.sealing;
}
