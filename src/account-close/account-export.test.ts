// The account export. Breaks when an export is held whole instead of
// written to R2 in parts, when a part exceeds its size, when an export
// past its cap is stored or not refused as export_too_large, when a
// failed export blocks the close, when the download serves another
// mode's or a deleted export, or when the object outlives its day.
import { describe, expect, it } from 'vitest';
import { createAccountExport } from '@/account-close/account-export-routes';
import { authenticateSession } from '@/api-kit/authenticate-session';
import { AUDIT_ACCOUNT_EXPORT_FAILED, AUDIT_ACCOUNT_EXPORTED } from '@/audit/audit-shared';
import { createR2BlobStore, type BlobStore } from '@/blobs/blobs-contract';
import { concatBytes } from '@/bytes/bytes-contract';
import { DAY, HOUR } from '@/clock/clock-contract';
import { createAppError } from '@/errors/app-error';
import { seedPriceList } from '@/seed/scenarios/scenario-builders';
import { callDashboard, seedSignedInAccount, type SignedInAccount } from '@/test-utils/dashboard-client';
import { startScenario } from '@/test-utils/scenario';
import { TEST_API_SECRETS, useTestApp } from '@/test-utils/setup-app';
import { seedPaidTopUp } from '@/test-utils/stripe-fixtures';
import { createTestClient } from '@/test-utils/test-client';
import { createRequestThroughAPI } from '@/test-utils/webhook-fixtures';

const app = useTestApp();

async function seedExportable(seed: number, requests: number): Promise<SignedInAccount> {
  const context = startScenario(app, seed);
  await seedPriceList(context);
  const signedIn = await seedSignedInAccount(app, context, { steppedUp: true });
  await seedPaidTopUp(context, { accountID: signedIn.account.accountID, mode: 'test', amountCents: 2500 });
  const client = createTestClient(app, signedIn.account.testKey.raw);
  for (let count = 0; count < requests; count += 1) await createRequestThroughAPI(client);
  return signedIn;
}

// The export as the dashboard runs it, with another blob store or limit.
async function runExport(signedIn: SignedInAccount, options: { readonly blobs: BlobStore; readonly maxBytes?: number }) {
  const deps = { database: app.db, clock: app.clock, secrets: TEST_API_SECRETS, vault: app.vault, deadlines: app.deadlines, blobs: options.blobs };
  const principal = await authenticateSession(deps, { token: signedIn.token, mode: 'test' });
  return createAccountExport({
    scope: { principal, deps },
    readRequestPage: async () => ({ data: [{ id: 'sr_synthetic', object: 'signature_request' }], hasMore: false }),
  }, { maxBytes: options.maxBytes ?? 1024 * 1024 });
}

type Part = { readonly key: string; readonly partNumber: number; readonly bytes: number };

// An R2 bucket that keeps multipart parts and records each part's size.
function createRecordingBucket() {
  const parts: Part[] = [];
  const objects = new Map<string, Uint8Array>();
  const aborted: string[] = [];
  return {
    parts, objects, aborted,
    put: async (key: string, value: Uint8Array) => {
      objects.set(key, value.slice());
    },
    get: async () => null,
    delete: async (key: string) => {
      objects.delete(key);
    },
    createMultipartUpload: async (key: string) => {
      const uploaded = new Map<number, Uint8Array>();
      return {
        uploadPart: async (partNumber: number, value: Uint8Array) => {
          parts.push({ key, partNumber, bytes: value.length });
          uploaded.set(partNumber, value.slice());
          return { partNumber, etag: `etag-${String(partNumber)}` };
        },
        complete: async () => {
          objects.set(key, concatBytes([...uploaded.values()]));
        },
        abort: async () => {
          aborted.push(key);
        },
      };
    },
  };
}

async function countAudit(action: string): Promise<number> {
  const [row] = await app.sql<{ n: number }>('select count(*)::int as n from audit_events where action = $1', [action]);
  return row?.n ?? 0;
}

describe('account export', () => {
  it('serves the requests, ledger and events as JSON lines for a day, then the deadlines pass removes it', async () => {
    const signedIn = await seedExportable(12_101, 2);
    const created = await callDashboard(app, { method: 'POST', path: '/test/account_exports' }, { token: signedIn.token });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = String(created.body['id']);
    const download = await app.api.request(`https://app.paperfulpost.test/dashboard/api/test/account_exports/${id}/download`, {
      headers: { cookie: `__Host-pfp_session=${signedIn.token}`, origin: 'https://app.paperfulpost.test', 'cf-connecting-ip': '198.51.100.20' },
    });
    expect(download.status).toBe(200);
    const lines = (await download.text()).trim().split('\n').map((line) => JSON.parse(line) as { section: string; kind?: string; available_after_cents?: number });
    expect(lines.map((line) => line.section).filter((section, index, all) => all.indexOf(section) === index)).toEqual(['header', 'signature_request', 'ledger_entry', 'event']);
    expect(lines.filter((line) => line.section === 'signature_request')).toHaveLength(2);
    const ledger = lines.filter((line) => line.section === 'ledger_entry');
    expect(ledger.map((line) => line.kind).sort()).toEqual(['charge', 'charge', 'top_up']);
    expect(ledger.at(-1)?.available_after_cents).toBe(2100);
    expect(await callDashboard(app, { method: 'GET', path: `/live/account_exports/${id}/download` }, { token: signedIn.token })).toMatchObject({ status: 401 });
    expect(await countAudit(AUDIT_ACCOUNT_EXPORTED)).toBe(1);

    app.clock.advance(2 * DAY + HOUR);
    await app.deadlinePass.run();
    expect([...app.blobs.objects.keys()].filter((key) => key.startsWith('exports/'))).toEqual([]);
    await app.sql('update account_sessions set idle_expires_at = $2, expires_at = $2 where account_id = $1', [signedIn.account.accountID, new Date(app.clock.now().getTime() + HOUR)]);
    expect((await callDashboard(app, { method: 'GET', path: `/test/account_exports/${id}/download` }, { token: signedIn.token })).status).toBe(404);
  });

  it('writes to R2 in parts no larger than the part size, and refuses past the cap without keeping an object', async () => {
    const signedIn = await seedExportable(12_102, 6);
    const bucket = createRecordingBucket();
    const exported = await runExport(signedIn, { blobs: createR2BlobStore(bucket, 1024) });
    const written = bucket.parts.filter((part) => part.key.endsWith(`${exported.id}.ndjson`));
    expect(written.length).toBeGreaterThan(1);
    expect(written.every((part) => part.bytes <= 1024)).toBe(true);
    expect(bucket.objects.get(exported.object_key)?.length).toBe(exported.sizeBytes);

    const stored = new Set(bucket.objects.keys());
    await expect(runExport(signedIn, { blobs: createR2BlobStore(bucket, 1024), maxBytes: exported.sizeBytes - 1 }))
      .rejects.toMatchObject({ code: 'ERR_EXPORT_TOO_LARGE' });
    expect([...bucket.objects.keys()]).toEqual([...stored]);
    expect(bucket.aborted).toHaveLength(1);
    expect(await app.sql(`select status from account_exports where object_key = $1`, [bucket.aborted[0]])).toEqual([{ status: 'too_large' }]);
  });

  it('records export_failed after a failed retry, and the account still closes', async () => {
    const signedIn = await seedExportable(12_103, 1);
    let attempts = 0;
    const failing: BlobStore = {
      ...app.blobs,
      putStream: async () => {
        attempts += 1;
        throw createAppError('ERR_INTERNAL');
      },
    };
    await expect(runExport(signedIn, { blobs: failing })).rejects.toMatchObject({ code: 'ERR_EXPORT_FAILED' });
    expect(attempts).toBe(2);
    expect(await countAudit(AUDIT_ACCOUNT_EXPORT_FAILED)).toBe(1);

    app.fetcher.handlers.set('https://api.stripe.com/v1/refunds', () => Response.json({ id: 're_synthetic_export', status: 'succeeded' }));
    expect((await callDashboard(app, { method: 'POST', path: '/test/account_close' }, { token: signedIn.token })).status).toBe(202);
    await app.tasks.drain();
    expect(await app.sql('select close_state from accounts where id = $1', [signedIn.account.accountID])).toEqual([{ close_state: 'closed' }]);
  });
});
