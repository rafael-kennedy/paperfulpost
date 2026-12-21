// The staff Worker's dependencies and its one way into the database: a
// transaction as pfp_staff with the verified login's Access subject set,
// from which the database derives the acting staff member.
import type { Clock } from '@/clock/clock-contract';
import { runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';
import type { RateLimiter } from '@/rate-limits/rate-limits-contract';
import { setStaffSubject, type AccessKeyStore, type AccessSettings, type VerifiedStaffLogin } from '@/staff/verify-access-jwt';

// Who a request is from: the Access JWT, or locally the configured email.
export type StaffIdentitySource =
  | { readonly kind: 'access'; readonly settings: AccessSettings; readonly keys: AccessKeyStore }
  | { readonly kind: 'local_dev'; readonly email: string };

export type StaffDeps = {
  // The staff host's origin: the only host answered and the only Origin
  // a POST is taken from.
  readonly origin: string;
  // Connected as pfp_staff_login: staff_* definer functions only.
  readonly database: AppDatabase;
  readonly clock: Clock;
  readonly rateLimiter: RateLimiter;
  readonly identity: StaffIdentitySource;
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
  // The built console page (Vite's dist-staff/), by path.
  readonly assets: (request: Request) => Promise<Response>;
};

export async function runStaffTransaction<T>(
  deps: Pick<StaffDeps, 'database' | 'clock'>,
  login: VerifiedStaffLogin,
  work: (tx: AppTransaction) => Promise<T>,
): Promise<T> {
  return runInTransaction(deps.database, { role: 'pfp_staff', apiKeyHMAC: null, clockOverride: deps.clock.override() }, async (tx) => {
    await setStaffSubject(tx, login);
    return work(tx);
  });
}
