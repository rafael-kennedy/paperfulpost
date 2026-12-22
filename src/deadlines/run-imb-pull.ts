// The nightly IV-MTR pull: USPS is asked where the returned envelope of each
// open request with a barcode has been seen. The events go in postal_events,
// and the first machine read moves the request to return_in_mail. The next
// night's marker is put before USPS is asked, so a failure waits a night:
// retrying a refused sign-in every hour would lock the account.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { toAppError } from '@/errors/app-error';
import { logDebugCause, logEvent } from '@/logging/logging-contract';
import { ALERT_IMB_PULL_FAILED } from '@/ops-alerts/ops-alerts-shared';
import type { IVMTRClient, PostalScan } from '@/postal/postal-contract';
import { transitionSignatureRequest } from '@/requests/requests-contract';
import { enqueueOutboxRows } from '@/webhooks/webhooks-contract';
import { putImbPullMarker } from '@/deadlines/deadlines-contract';
import { runAsDeadlines, type DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { IMB_MARKER_PREFIX, readHourStart, readImbMarkerKeyForHour } from '@/deadlines/read-deadline-marker-key';

export type ImbPullDeps = DeadlinePassDeps & { readonly ivmtr: IVMTRClient };

// One IV-MTR call per request, so a night is bounded.
const IMB_PULL_BOUND = 500;

const openSchema = z.array(z.object({ id: z.string(), imb_digits: z.string() }));
const boundSchema = z.object({ bound: z.boolean() });
const standingSchema = z.object({ status: z.string(), status_detail: z.string().nullable() });

async function insertScans(tx: AppTransaction, requestID: string, scans: readonly PostalScan[]): Promise<void> {
  for (const scan of scans) {
    await tx.execute(sql`
      insert into postal_events (request_id, account_id, mode, occurred_at, facility_zip, operation, kind)
      select r.id, r.account_id, r.mode, ${scan.occurredAt.toISOString()}::timestamptz, ${scan.facilityZIP}, ${scan.operation}, ${scan.kind}
      from requests r where r.id = ${requestID}
      on conflict do nothing`);
  }
}

async function recordScans(deps: DeadlinePassDeps, requestID: string, scans: readonly PostalScan[]): Promise<void> {
  const outboxIDs = await runAsDeadlines(deps, async (tx) => {
    const [row] = await queryRows(tx, sql`select deadline_imb_bind(${requestID}) as bound`);
    if (!boundSchema.parse(row).bound) return [];
    await insertScans(tx, requestID, scans);
    if (!scans.some((scan) => scan.kind === 'physical')) return [];
    const [standing] = await queryRows(tx, sql`select status, status_detail from requests where id = ${requestID}`);
    const { status, status_detail: detail } = standingSchema.parse(standing);
    if (status !== 'awaiting_signer' || detail === 'return_in_mail') return [];
    const recorded = await transitionSignatureRequest(tx, deps, { requestID, status: 'awaiting_signer', statusDetail: 'return_in_mail', outcome: null, source: 'mail' });
    return [recorded.outboxID];
  });
  await enqueueOutboxRows(deps.queue, outboxIDs);
}

export type ImbPullReport = { readonly asked: number; readonly failed: number };

// Null when no pull was due and the database was not touched.
export async function runImbPull(deps: ImbPullDeps): Promise<ImbPullReport | null> {
  const now = deps.clock.now();
  const currentKey = readImbMarkerKeyForHour(readHourStart(now));
  const due = (await deps.markers.listKeys(IMB_MARKER_PREFIX)).filter((key) => key <= currentKey);
  if (due.length === 0) return null;
  const open = openSchema.parse(await runAsDeadlines(deps, async (tx) => queryRows(tx, sql`select id, imb_digits from deadline_imb_open(${IMB_PULL_BOUND})`)));
  if (open.length > 0) await putImbPullMarker(deps.markers, now);
  for (const key of due) await deps.markers.delete(key);
  let failed = 0;
  for (const request of open) {
    try {
      const scans = await deps.ivmtr.readScans(request.imb_digits);
      if (scans.length > 0) await recordScans(deps, request.id, scans);
    } catch (error) {
      failed += 1;
      logEvent({ level: 'error', code: toAppError(error).code, queue: 'deadlines:imb' });
      logDebugCause(error);
    }
  }
  if (failed > 0) await deps.alertOperator(ALERT_IMB_PULL_FAILED, { failed });
  return { asked: open.length, failed };
}
