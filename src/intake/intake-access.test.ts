// What pfp_staff reaches with pfp.staff_request set: through its policies
// and custody_append, only the one request bound, and only while the
// acting staff member holds an open intake with a page of it. The shared
// transition runs as pfp_staff on that basis, so this alarms on a policy
// widened, the claim check dropped, or a released claim keeping its reach.
import { describe, expect, it } from 'vitest';
import type { DBRole } from '@/database/database-contract';
import { createIntakeFixtures, STAFF } from '@/test-utils/create-intake-fixtures';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();
const { arrange, createStamped, callStaff, scan } = createIntakeFixtures(app);

// Request A split from an intake the verifier holds at its check; request
// B, another account's, received through another envelope.
async function arrangeClaimed(seed: number) {
  const { live, otherLive } = await arrange(seed);
  const stamped = await createStamped(live);
  const other = await createStamped(otherLive);
  const { intake } = await scan([stamped]);
  await scan([other]);
  expect((await callStaff(STAFF.verifier, `/intakes/${intake}/claim`, {})).body).toMatchObject({ step: 'check' });
  return { intake, claimed: stamped.id, other: other.id };
}

type Reach = { readonly requests: unknown; readonly events: unknown; readonly charges: unknown; readonly updated: unknown; readonly custody: unknown };

// What the role reaches as the staff member with the given email, with
// pfp.staff_request set to requestID.
async function readReach(email: string, requestID: string, role: DBRole = 'pfp_staff'): Promise<Reach> {
  const call = async (text: string, params: unknown[] = []) => {
    const outcome = await app.callAs({ role, staffSubject: `local-dev:${email}`, staffRequest: requestID, text, params });
    return outcome.code ?? outcome.rows;
  };
  return {
    requests: await call('select id from requests order by id'),
    events: await call('select distinct request_id from events order by 1'),
    charges: await call('select distinct request_id from request_charges order by 1'),
    updated: await call('update requests set updated_at = updated_at where id = $1 returning id', [requestID]),
    custody: await call(`select custody_append($1, 'intake.probe', '{}'::jsonb) as seq`, [requestID]),
  };
}

const NOTHING = { requests: [], events: [], charges: [], updated: [], custody: 'ERR_NOT_FOUND' };

describe('staff request reach', () => {
  it('reaches only the bound request of the claimed intake, and nothing for another request, another staff member or another role', async () => {
    const { claimed, other } = await arrangeClaimed(541);
    expect(await readReach(STAFF.verifier, claimed)).toEqual({
      requests: [{ id: claimed }], events: [{ request_id: claimed }], charges: [{ request_id: claimed }], updated: [{ id: claimed }], custody: [{ seq: expect.any(Number) }],
    });
    expect(await readReach(STAFF.verifier, other)).toEqual(NOTHING);
    // The receiver signed in too, but holds nothing now.
    expect(await readReach(STAFF.receiver, claimed)).toEqual(NOTHING);
    expect((await readReach(STAFF.verifier, claimed, 'pfp_app')).custody).toBe('ERR_NOT_FOUND');
  });

  it('reaches nothing once the claim is released', async () => {
    const { intake, claimed } = await arrangeClaimed(542);
    await callStaff(STAFF.verifier, `/intakes/${intake}/submit`, {});
    expect(await readReach(STAFF.verifier, claimed)).toEqual(NOTHING);
  });
});
