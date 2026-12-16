// Verify-22, V22-3: delete_data on a canceled request racing a Complete on
// the request's open dev intake must not deadlock. intake_complete locks
// the intake, then the request; delete_data must take them in that order.
// The intake transaction takes its intake lock first (an intake_match that
// matches nothing locks the intake through app_intake_for_update, as
// intake_complete's first statement does, and touches no request row) and
// is held while delete_data starts on another connection as pfp_app; only
// then does it run intake_complete itself.
// Real parallel connections as the real login roles.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateIntake } from '@/intake/generate-intake';
import { intakesTable } from '@/intake/intake-schema';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { seedAccount, seedRequest } from '@/seed/scenarios/scenario-builders';
import { openRaceDatabase, type RaceDatabase } from '@/test-utils/concurrency-database';

let race: RaceDatabase;

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

async function waitForLockWait(settled: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !settled(); attempt += 1) {
    const waiting = await race.owner(`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
    if (waiting.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function describeError(error: unknown): string {
  const cause = typeof error === 'object' && error !== null && 'cause' in error ? error.cause : error;
  return cause instanceof Error ? cause.message : String(cause);
}

describe('delete_data racing a Complete on an open intake', () => {
  it('waits for the intake instead of deadlocking, then discards it', async () => {
    const account = await seedAccount(race.context);
    const request = await seedRequest(race.context, account, { status: 'canceled' });
    const intake = generateIntake({ requestID: request.requestID }, race.context.rng);
    await insertGeneratedRow(race.context.sql, intakesTable, intake);

    let deleteSettled = false;
    let deletion: Promise<string | null> = Promise.resolve(null);
    let completed = 'not run';
    await race.openDatabase('pfp_intake_dev_login').transaction(async (tx) => {
      await tx.execute(sql`set local role pfp_intake_dev`);
      await tx.execute(sql`select set_config('pfp.intake_id', ${intake.id}, true)`);
      await tx.execute(sql`select * from intake_match(1, 'no-such-code', 'no-crop')`);
      deletion = race.callAs({ login: 'pfp_app_login', apiKeyHMAC: account.testKey.hmac, text: 'select * from request_delete_data($1)', params: [request.requestID] }).finally(() => {
        deleteSettled = true;
      });
      await waitForLockWait(() => deleteSettled);
      // The request is canceled, so Complete is refused, but only after it
      // has locked the request.
      completed = await tx.execute(sql`select * from intake_complete('refused', '[]'::jsonb)`).then(() => 'completed', describeError);
    });

    expect([completed, await deletion]).toEqual(['ERR_TRANSITION_INVALID', null]);
    expect(await race.owner('select state, data_key_wrapped from intakes where id = $1', [intake.id])).toEqual([{ state: 'discarded', data_key_wrapped: null }]);
  });
});
