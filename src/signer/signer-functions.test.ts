// The unauthenticated routes, at the database:
// signer_resolve and pdf_resolve are the only doors pfp_public has, each
// returns one request or nothing, and they follow the links' lifetime
// rule. signer-routes.test.ts has the same alarms at the routes.
import { describe, expect, it } from 'vitest';
import { HOUR } from '@/clock/clock-contract';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';
import { seedAccount, seedRequest, type SeededRequest } from '@/seed/scenarios/scenario-builders';

const app = useTestApp();

// signer_resolve takes the signer token and the link ID of the page's
// path, which must name the same request.
async function resolve(fn: 'signer_resolve' | 'pdf_resolve', token: string | null, linkID: string | null = null): Promise<string[]> {
  const text = fn === 'signer_resolve' ? 'select request_id from signer_resolve($1, $2)' : 'select request_id from pdf_resolve($1)';
  const params = [await app.hashLinkToken(token ?? ''), ...(fn === 'signer_resolve' ? [await app.hashLinkToken(linkID ?? '')] : [])];
  const outcome = await app.callAs({ role: 'pfp_public', text, params });
  expect(outcome.code).toBeNull();
  return outcome.rows.map((row) => String(row['request_id']));
}

async function resolvesBoth(request: SeededRequest): Promise<boolean> {
  const signer = await resolve('signer_resolve', request.signerToken, request.signerLinkID);
  const pdf = await resolve('pdf_resolve', request.pdfToken);
  expect(signer).toEqual(pdf);
  return signer.length === 1 && signer[0] === request.requestID;
}

async function arrange() {
  const context = startScenario(app, 31);
  const account = await seedAccount(context);
  const other = await seedRequest(context, account, { status: 'awaiting_signer' });
  return { context, account, other };
}

describe('signer and PDF link resolution', () => {
  it('resolves a live link to its own request only, for each status the lifetime rule allows', async () => {
    const { context, account, other } = await arrange();
    const allowed = [
      await seedRequest(context, account, { status: 'awaiting_signer' }),
      await seedRequest(context, account, { status: 'processing', overrides: { statusDetail: 'received' } }),
      await seedRequest(context, account, { status: 'requires_action', overrides: { statusDetail: 'missing_page' } }),
    ];
    for (const request of [...allowed, other]) expect(await resolvesBoth(request)).toBe(true);
    // The PDF token is not a signer token, and the reverse.
    expect(await resolve('signer_resolve', other.pdfToken, other.signerLinkID)).toEqual([]);
    expect(await resolve('pdf_resolve', other.signerToken)).toEqual([]);
    // A token and another request's link ID resolve nothing.
    expect(await resolve('signer_resolve', other.signerToken, allowed[0]?.signerLinkID ?? null)).toEqual([]);
  });

  it('resolves nothing once a link is rotated, canceled, completed, past checking, expired, created over 24 hours ago in test mode, or its data deleted', async () => {
    const { context, account } = await arrange();
    const changes: Record<string, string> = {
      rotated: `signer_token_hmac = 'rotated-a', signer_link_hmac = 'rotated-c', pdf_token_hmac = 'rotated-b'`,
      canceled: `status = 'canceled', status_detail = 'by_caller', canceled_at = now()`,
      completed: `status = 'completed', status_detail = null, outcome = 'signed'`,
      expired: `status = 'expired', status_detail = null`,
      checking: `status = 'processing', status_detail = 'checking'`,
      pastExpiresAt: `expires_at = $2::timestamptz - interval '1 second'`,
      // Counted from create, so a rotation the moment before does not help.
      testLinkAged: `created_at = $2::timestamptz - interval '24 hours 1 second', links_issued_at = $2::timestamptz`,
      dataDeleted: `status = 'canceled', status_detail = 'by_caller', data_deleted_at = now(), signer_name_sealed = null,
        signer_address_sealed = null, metadata_sealed = null, name_hmac = null, address_hmac = null, stamped_object_key = null,
        signer_token_hmac = null, signer_link_hmac = null, pdf_token_hmac = null, signer_city = null, signer_state = null`,
      accountClosed: 'updated_at = now()',
    };
    const stillResolving: string[] = [];
    for (const [name, change] of Object.entries(changes)) {
      const request = await seedRequest(context, account, { status: 'awaiting_signer' });
      expect(await resolvesBoth(request)).toBe(true);
      const params = change.includes('$2') ? [request.requestID, app.clock.now().toISOString()] : [request.requestID];
      await app.sql(`update requests set ${change} where id = $1`, params);
      if (name === 'accountClosed') await app.sql(`update accounts set close_state = 'closed', closing_at = now(), closed_at = now() where id = $1`, [account.accountID]);
      if ((await resolve('signer_resolve', request.signerToken, request.signerLinkID)).length > 0) stillResolving.push(`${name} signer`);
      if ((await resolve('pdf_resolve', request.pdfToken)).length > 0) stillResolving.push(`${name} pdf`);
      if (name === 'accountClosed') await app.sql('update accounts set close_state = null, closing_at = null, closed_at = null where id = $1', [account.accountID]);
    }
    expect(stillResolving).toEqual([]);
  });

  it('keeps a live-mode link past 24 hours, and a test-mode link for just under 24 hours', async () => {
    const { context, account } = await arrange();
    const test = await seedRequest(context, account, { status: 'awaiting_signer' });
    const live = await seedRequest(context, account, { status: 'awaiting_signer', mode: 'live' });
    app.clock.advance(24 * HOUR - 1000);
    expect(await resolvesBoth(test)).toBe(true);
    app.clock.advance(2000);
    expect(await resolvesBoth(test)).toBe(false);
    expect(await resolvesBoth(live)).toBe(true);
  });

  it('gives pfp_public no table and no function but the resolvers', async () => {
    const tables = await app.sql<{ name: string }>(`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('pfp_public', c.oid, 'select, insert, update, delete')`);
    expect(tables).toEqual([]);
    const functions = await app.sql<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('pfp_public', p.oid, 'execute') order by 1`);
    expect(functions.map((row) => row.name)).toEqual(['files_resolve_download', 'files_resolve_result_scan', 'files_resolve_staff_link', 'pdf_resolve', 'signer_frame_origins', 'signer_resolve']);
  });

  // signer_resolve hands the signer page what it shows and nothing else:
  // no wrapped key, no account ID, no status.
  it('returns only the signer page fields from signer_resolve', async () => {
    const columns = await app.sql<{ name: string }>(`
      select unnest(proargnames) as name from pg_proc where proname = 'signer_resolve' offset 2`);
    expect(columns.map((row) => row.name)).toEqual([
      'request_id', 'mode', 'page_count', 'support_contact', 'embed_origins', 'account_name', 'stamped_object_key', 'link_generation',
    ]);
  });

  it('stores no raw signer or PDF token anywhere', async () => {
    const { context, account, other } = await arrange();
    const more = await seedRequest(context, account, { status: 'requires_action' });
    const tokens = [other.signerToken, other.signerLinkID, other.pdfToken, more.signerToken, more.signerLinkID, more.pdfToken].filter((token) => token !== null);
    expect(tokens).toHaveLength(6);
    const columns = await app.sql<{ table: string; column: string }>(`
      select table_name as table, column_name as column from information_schema.columns
      where table_schema = 'public' and data_type in ('text', 'jsonb', 'ARRAY') and table_name <> '__migrations'`);
    const found: string[] = [];
    for (const { table, column } of columns) {
      const rows = await app.sql<{ n: number }>(`select count(*)::int as n from ${table} where ${column}::text like any($1)`, [tokens.map((token) => `%${token}%`)]);
      if ((rows[0]?.n ?? 0) > 0) found.push(`${table}.${column}`);
    }
    expect(found).toEqual([]);
  });
});
