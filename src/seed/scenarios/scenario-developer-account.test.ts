// The seed scenario must build a world the app itself accepts: its test key
// is an identity, its sealed fields open, its live link resolves with the
// local embed origin, its metadata is filterable, and its ledger, balance,
// user and acceptances are readable and agree.
import { describe, expect, it } from 'vitest';
import { LOCAL_EMBED_ORIGIN, scenarioDeveloperAccount } from '@/seed/scenarios/scenario-developer-account';
import { SEEDED_TOP_UP_CENTS } from '@/seed/scenarios/seed-dashboard-account';
import { LOCAL_STAFF_EMAIL } from '@/seed/scenarios/seed-local-staff';
import { signInStaff } from '@/staff/sign-in-staff';
import { readDevStaffLogin } from '@/staff/verify-access-jwt';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';

const app = useTestApp();

describe('developer account scenario', () => {
  it('seeds an account the database, the vault and the signer resolver all accept', async () => {
    const world = await scenarioDeveloperAccount(startScenario(app, 20261216));
    const asKey = async (text: string, params: unknown[] = []) =>
      (await app.callAs({ role: 'pfp_app', apiKeyHMAC: await app.hashAPIKey(world.testKey.raw), text, params })).rows;
    expect(await asKey('select status, status_detail, outcome from requests order by status')).toEqual([
      { status: 'awaiting_signer', status_detail: 'delivered', outcome: null },
      { status: 'completed', status_detail: null, outcome: 'signed' },
      { status: 'processing', status_detail: 'received', outcome: null },
    ]);
    expect(await asKey('select support_contact from accounts')).toEqual([{ support_contact: 'mailto:support@example.com' }]);
    expect(await asKey('select count(*)::int as n from webhook_endpoints')).toEqual([{ n: 1 }]);
    expect(world.endpoint.secret).toMatch(/^whsec_/u);

    const [waiting] = world.requests;
    if (waiting?.signerToken == null) throw new TypeError('the waiting request has a link');
    const [sealed] = await app.sql<{ name: string; metadata: string }>(
      'select signer_name_sealed as name, metadata_sealed as metadata from requests where id = $1', [waiting.requestID]);
    const opened = await app.vault.openFields(waiting.context, { signer_name: sealed?.name ?? '', metadata: sealed?.metadata ?? '' });
    expect(opened['signer_name']).toMatch(/\S \S/u);
    const metadata: unknown = JSON.parse(opened['metadata'] ?? '{}');
    expect(metadata).toEqual({ caller_ref: expect.stringMatching(/^ref-/u) });

    const resolved = await app.callAs({
      role: 'pfp_public', text: 'select request_id, embed_origins from signer_resolve($1, $2)',
      params: [await app.hashLinkToken(waiting.signerToken), await app.hashLinkToken(waiting.signerLinkID ?? '')],
    });
    expect(resolved.rows).toEqual([{ request_id: waiting.requestID, embed_origins: [LOCAL_EMBED_ORIGIN] }]);

    const [hmac] = await app.vault.computeIndexHMACs(world.indexKey, [['metadata', 'caller_ref', (metadata as { caller_ref: string }).caller_ref]]);
    expect(await asKey('select request_id from metadata_index where entry_hmac = $1', [hmac])).toEqual([{ request_id: waiting.requestID }]);
    expect(await asKey('select line, cents from price_list order by line')).toEqual([
      { line: 'attestation', cents: 500 }, { line: 'creation_fee', cents: 5 }, { line: 'hold', cents: 200 }, { line: 'hold_further_year', cents: 150 },
      { line: 'minimum', cents: 200 }, { line: 'outbound_letter', cents: 300 }, { line: 'outbound_page', cents: 20 }, { line: 'pages', cents: 50 },
      { line: 'release', cents: 800 }, { line: 'release_postage', cents: 1197 }, { line: 'unbranded', cents: 100 },
    ]);

    // The ledger agrees with the requests' charges and the cached balance:
    // the top-up less three $2.00 creates, two of them settled.
    expect(await asKey(`select kind, sum(cents)::int as cents from ledger_entries group by kind order by kind`)).toEqual([
      { kind: 'charge', cents: -600 }, { kind: 'settle', cents: 400 }, { kind: 'top_up', cents: SEEDED_TOP_UP_CENTS },
    ]);
    expect(await asKey('select available_cents from account_balances')).toEqual([{ available_cents: SEEDED_TOP_UP_CENTS - 600 }]);
    expect(await asKey('select email from account_users')).toEqual([{ email: world.dashboard.email }]);
    expect(await asKey(`select d.kind from legal_acceptances a join legal_documents d on d.id = a.document_id order by d.kind`))
      .toEqual([{ kind: 'aup' }, { kind: 'dpa' }, { kind: 'terms' }]);

    // The local staff Worker's stand-in login signs in as the seeded
    // staff member, an admin.
    const staff = await signInStaff({ database: app.db, clock: app.clock, alertOperator: async () => true }, readDevStaffLogin(LOCAL_STAFF_EMAIL, app.clock.now()));
    expect(staff).toEqual({ staff_id: world.staff.staffID, email: LOCAL_STAFF_EMAIL, roles: ['admin'] });
  });
});
