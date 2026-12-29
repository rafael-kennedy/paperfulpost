// The originals' door for other features: the custodian's staff routes,
// and the close of a request a correction completed after its paper was
// filed.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { finishOriginalChange } from '@/originals/finish-original-change';
import { createOriginalsStaffRoutes } from '@/originals/originals-staff-routes';
import type { TransitionDeps } from '@/requests/requests-contract';

// The custodian's routes as a sub-app for the staff app to mount with
// app.route('/', ...), after its own checks.
export function createStaffOriginalsRoutes() {
  return createOriginalsStaffRoutes();
}

const closedRowSchema = z.object({ closed: z.boolean() });

// After a correction completed a request bound by the caller's claim: if
// its paper already has its disposition, the request closes now (hold
// settled, receipt built); otherwise a request that already had its
// receipt gets an addendum for the correction.
export async function closeCorrectedRequest(tx: AppTransaction, deps: TransitionDeps, requestID: string): Promise<void> {
  const row = closedRowSchema.parse((await queryRows(tx, sql`select staff_request_close_if_done(${requestID}) as closed`))[0]);
  await finishOriginalChange(tx, deps, { requestID, disposed: false, closed: row.closed });
}
