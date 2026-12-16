// verify-20, V20-2: the dev intake's role reaches, through its policies
// and definer functions, only the one test request its open intake
// matched. The shared transition runs as pfp_intake_dev on that basis
// (plan 0002, Deviations, "Intake identity"), so this alarms on a policy
// widened, the role check dropped, a mode filter dropped, or a closed
// intake keeping its reach.
import { describe, expect, it } from 'vitest';
import { createIntakeFixtures, cropsFor } from '@/test-utils/create-intake-fixtures';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();
const { arrange, createStamped, callIntake, upload } = createIntakeFixtures(app);

const MAIL_FIELDS = {
  delivery: 'mail', 'signer[address][line1]': '1 Synthetic Way', 'signer[address][city]': 'Testville', 'signer[address][state]': 'KY', 'signer[address][postal_code]': '40403',
};

// Request A matched by an open intake; request B, another account's test
// request, with its own events, charges and files.
async function arrangeMatched(seed: number) {
  const { client, otherClient } = await arrange(seed);
  const stamped = await createStamped(client);
  const other = await createStamped(otherClient);
  const intake = await upload([stamped.pdf]);
  expect((await callIntake(`/intakes/${intake}/match`, { crops: await cropsFor(stamped) })).body).toMatchObject({ request_id: stamped.id });
  return { intake, matched: stamped.id, other: other.id, client };
}

type Reach = { readonly requests: unknown; readonly events: unknown; readonly charges: unknown; readonly files: unknown; readonly updated: unknown; readonly custody: unknown };

// What the role reaches with pfp.intake_id set to intakeID: each table it
// is granted, an update of the request, and a custody append to it.
async function readReach(intakeID: string, requestID: string, role: 'pfp_intake_dev' | 'pfp_app' = 'pfp_intake_dev'): Promise<Reach> {
  const call = async (text: string, params: unknown[] = []) => {
    const outcome = await app.callAs({ role, intakeID, text, params });
    return outcome.code ?? outcome.rows;
  };
  return {
    requests: await call('select id from requests order by id'),
    events: await call('select distinct request_id from events order by 1'),
    charges: await call('select distinct request_id from request_charges order by 1'),
    files: await call('select id from files'),
    updated: await call('update requests set updated_at = updated_at where id = $1 returning id', [requestID]),
    custody: await call(`select custody_append($1, 'intake.probe', '{}'::jsonb) as seq`, [requestID]),
  };
}

const NOTHING = { requests: [], events: [], charges: [], files: [], updated: [], custody: 'ERR_NOT_FOUND' };

describe('dev intake row reach', () => {
  it('reaches only the matched test request while its intake is open, and nothing with an empty, unknown or other role\'s intake ID', async () => {
    const { intake, matched, other } = await arrangeMatched(541);
    expect(await readReach(intake, matched)).toEqual({
      requests: [{ id: matched }], events: [{ request_id: matched }], charges: [{ request_id: matched }], files: [], updated: [{ id: matched }], custody: [{ seq: expect.any(Number) }],
    });
    expect(await readReach(intake, other)).toMatchObject({ updated: [], custody: 'ERR_NOT_FOUND' });
    expect(await readReach('', matched)).toEqual(NOTHING);
    expect(await readReach('itk_unknown', matched)).toEqual(NOTHING);
    // Another role setting pfp.intake_id is not the intake.
    expect((await readReach(intake, matched, 'pfp_app')).custody).toBe('ERR_NOT_FOUND');
    expect((await app.callAs({ role: 'pfp_app', intakeID: intake, text: 'select * from intake_read()' })).code).toMatch(/permission denied/u);
  });

  it('reaches nothing once its intake is closed', async () => {
    const { intake, matched } = await arrangeMatched(542);
    expect((await callIntake(`/intakes/${intake}/discard`, {})).body).toMatchObject({ state: 'discarded' });
    expect(await readReach(intake, matched)).toEqual(NOTHING);
  });

  it('reaches nothing of a matched request that is not in test mode, and lists no live letter', async () => {
    const { intake, matched, client } = await arrangeMatched(543);
    const mailed = await createStamped(client, 1, MAIL_FIELDS);
    // Arranged past the foreign keys, which name the mode.
    await app.sql('set session_replication_role = replica');
    await app.sql(`update requests set mode = 'live' where id = any($1)`, [[matched, mailed.id]]);
    for (const table of ['events', 'request_charges']) await app.sql(`update ${table} set mode = 'live' where request_id = $1`, [matched]);
    await app.sql('set session_replication_role = default');
    expect(await readReach(intake, matched)).toEqual(NOTHING);
    expect((await app.callAs({ role: 'pfp_intake_dev', text: 'select request_id from intake_letters(null)' })).rows).toEqual([]);
  });
});
