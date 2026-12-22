// The staff Worker's dependencies, its Hono environment, and its one way
// into the database: a transaction as pfp_staff with the verified login's
// Access subject set, from which the database derives the acting staff
// member. Features that add staff routes (the intake) build on these.
import type { BlobStore } from '@/blobs/blobs-contract';
import type { Clock } from '@/clock/clock-contract';
import { runInTransaction, type AppDatabase, type AppTransaction } from '@/database/database-contract';
import type { MarkerStore } from '@/events/events-contract';
import type { AlertIDs } from '@/ops-alerts/ops-alerts-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';
import type { PDFWorkerClient } from '@/pdf-worker/pdf-worker-contract';
import type { RateLimiter } from '@/rate-limits/rate-limits-contract';
import type { StaffMember } from '@/staff/staff-shared';
import { setStaffSubject, type AccessKeyStore, type AccessSettings, type VerifiedStaffLogin } from '@/staff/verify-access-jwt';
import type { VaultClient } from '@/vault/vault-contract';
import type { WebhookQueue } from '@/webhooks/webhooks-contract';

// Who a request is from: the Access JWT, or locally the configured email.
export type StaffIdentitySource =
  | { readonly kind: 'access'; readonly settings: AccessSettings; readonly keys: AccessKeyStore }
  | { readonly kind: 'local_dev'; readonly email: string };

export type StaffDeps = {
  // The staff host's origin: the only host answered and the only Origin
  // a POST is taken from.
  readonly origin: string;
  // Connected as pfp_staff_login: staff_* definer functions, and the shared
  // transition's writes to the one request staff_request_bind bound.
  readonly database: AppDatabase;
  readonly clock: Clock;
  readonly rateLimiter: RateLimiter;
  readonly identity: StaffIdentitySource;
  readonly alertOperator: (code: AlertCode, ids: AlertIDs) => Promise<unknown>;
  // The built console page (Vite's dist-staff/), by path.
  readonly assets: (request: Request) => Promise<Response>;
  readonly vault: VaultClient;
  readonly pdf: PDFWorkerClient;
  readonly blobs: BlobStore;
  readonly queue: WebhookQueue;
  readonly outboxMarker: MarkerStore;
  // DEADLINES: the custodian puts the marker for each hold's end, a
  // release address's deletion and a frozen account's filed paper.
  readonly deadlines: MarkerStore;
  // The server-side QR decoder (createQRDecoder in intake-contract.ts).
  readonly decodeQR: (png: Uint8Array) => Promise<string[]>;
  // The files origin, where the staff door (/s/) serves document views.
  readonly filesOrigin: string;
  // apiKeyPepper hashes the test key of an account made on the admin's
  // "Create test account" call, as the API Worker hashes every key.
  readonly secrets: { readonly pageCodePepper: string; readonly staffFilesLinkKey: string; readonly apiKeyPepper: string };
};

// contentSecurityPolicy, when a route sets it, replaces the default policy
// on its answer (the intake page and its renderer).
export type StaffHonoEnv = {
  Variables: { deps: StaffDeps; login: VerifiedStaffLogin; staff: StaffMember; contentSecurityPolicy: string | undefined };
};

// One signed-in staff request: what a staff operation runs with.
export type StaffCall = { readonly deps: StaffDeps; readonly login: VerifiedStaffLogin };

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
