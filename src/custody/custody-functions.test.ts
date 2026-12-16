// Plan 0002 Tests, Data handling (R3-6): the custody chain and the audit
// log cannot be changed by pfp_app, altering a custody row breaks chain
// verification, and the chain hashes the RFC 8785 form plan B's offline
// verifier will recompute.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { generateCustodyEntry } from '@/custody/generate-custody-entry';
import { seedAccount, seedRequest } from '@/seed/scenarios/scenario-builders';
import { useTestApp } from '@/test-utils/setup-app';
import { startScenario } from '@/test-utils/scenario';

const app = useTestApp();

// An independent RFC 8785 serializer for the values custody bodies allow.
function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

type CustodyRow = {
  seq: number; chain: string; request_id: string; account_id: string; mode: string; type: string; actor: string;
  role: string | null; body: unknown; prev_hash: string; hash: string; created_at: string;
};

async function arrangeChain(entries: number, seed = 12) {
  const context = startScenario(app, seed);
  const account = await seedAccount(context);
  const request = await seedRequest(context, account, { status: 'awaiting_signer' });
  for (let index = 0; index < entries; index += 1) {
    const entry = generateCustodyEntry({}, context.rng);
    const outcome = await app.callAs({
      role: 'pfp_app', apiKeyHMAC: account.testKey.hmac, commit: true,
      text: 'select custody_append($1, $2, $3::jsonb)', params: [request.requestID, entry.type, JSON.stringify(entry.body)],
    });
    expect(outcome.code).toBeNull();
    app.clock.advance(1234);
  }
  return { account, request, chain: `request:${request.requestID}` };
}

async function firstBrokenSeq(chain: string): Promise<number | null> {
  const [row] = await app.sql<{ seq: number | null }>('select app_custody_first_broken_seq($1) as seq', [chain]);
  return row?.seq ?? null;
}

describe('custody chain and audit log', () => {
  it('chains each row to the last with the SHA-256 of prev_hash and the RFC 8785 row', async () => {
    const { chain } = await arrangeChain(3);
    const rows = await app.sql<CustodyRow>(`
      select seq, chain, request_id, account_id, mode, type, actor, role, body, prev_hash, hash,
        to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at
      from custody_events where chain = $1 order by seq`, [chain]);
    expect(rows.map((row) => row.seq)).toEqual([1, 2, 3]);
    let previous = '0'.repeat(64);
    for (const row of rows) {
      const { hash, prev_hash: prevHash, ...fields } = row;
      expect(prevHash).toBe(previous);
      expect(hash).toBe(createHash('sha256').update(prevHash + canonicalize(fields)).digest('hex'));
      previous = hash;
    }
    expect(await firstBrokenSeq(chain)).toBeNull();
  });

  it('fails verification at the first altered or removed row', async () => {
    const { chain } = await arrangeChain(4);
    await app.sql(`update custody_events set body = '{"document_sha256": "altered"}' where chain = $1 and seq = 2`, [chain]);
    expect(await firstBrokenSeq(chain)).toBe(2);
    const fresh = await arrangeChain(4, 14);
    await app.sql('delete from custody_events where chain = $1 and seq = 3', [fresh.chain]);
    expect(await firstBrokenSeq(fresh.chain)).toBe(4);
  });

  it('refuses pfp_app any update or delete of custody rows and audit rows', async () => {
    const { account, chain } = await arrangeChain(1);
    expect(await app.sql('select 1 from audit_events')).not.toEqual([]);
    const attempts = [
      `update custody_events set type = 'forged' where chain = '${chain}'`,
      `delete from custody_events where chain = '${chain}'`,
      `insert into custody_events (chain, seq, type, actor, body, prev_hash, hash, created_at, account_id, mode)
         values ('${chain}', 99, 'forged', 'x', '{}', '', '', now(), '${account.accountID}', 'test')`,
      `update audit_events set action = 'AUDIT_FORGED'`,
      'delete from audit_events',
      'truncate custody_events',
    ];
    const accepted: string[] = [];
    for (const text of attempts) {
      const outcome = await app.callAs({ role: 'pfp_app', apiKeyHMAC: account.testKey.hmac, text, commit: true });
      if (!(outcome.code ?? '').includes('permission denied')) accepted.push(`${text}: ${outcome.code ?? 'accepted'}`);
    }
    expect(accepted).toEqual([]);
    expect(await firstBrokenSeq(chain)).toBeNull();
  });

  it('refuses a body with a number the canonical form cannot hold exactly', async () => {
    const context = startScenario(app, 13);
    const account = await seedAccount(context);
    const request = await seedRequest(context, account, { status: 'awaiting_signer' });
    const append = async (body: string) => app.callAs({
      role: 'pfp_app', apiKeyHMAC: account.testKey.hmac, text: `select custody_append($1, 'scan.received', $2::jsonb)`, params: [request.requestID, body],
    });
    expect((await append('{"pages": 3}')).code).toBeNull();
    expect((await append('{"ratio": 0.5}')).code).toBe('ERR_CUSTODY_BODY_INVALID');
    expect((await append('{"big": 9007199254740993}')).code).toBe('ERR_CUSTODY_BODY_INVALID');
    expect((await append('[1]')).code).toBe('ERR_CUSTODY_BODY_INVALID');
  });
});
