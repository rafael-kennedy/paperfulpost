// Delete_data on a canceled request racing a staff step on an open intake
// with a page of the request must not deadlock. The staff functions lock
// the intake (app_intake_claimed), then the request (staff_request_bind);
// delete_data must take them in that order. The staff transaction takes
// its intake lock first (staff_intake_read, which touches no request row)
// and is held while delete_data starts on another connection as pfp_app;
// only then does it bind the request itself.
// Real parallel connections as the real login roles.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateIntake, generateIntakePage } from '@/intake/generate-intake';
import { generatePickup } from '@/intake/generate-pickup';
import { intakePagesTable, intakesTable, pickupsTable } from '@/intake/intake-schema';
import { insertGeneratedRow } from '@/seed/insert-generated-row';
import { generateStaff } from '@/staff/generate-staff';
import { generateStaffRole } from '@/staff/generate-staff-role';
import { staffRolesTable, staffTable } from '@/staff/staff-schema';
import { seedAccount, seedRequest } from '@/seed/scenarios/scenario-builders';
import { openRaceDatabase, type RaceDatabase, waitForLockWait } from '@/test-utils/concurrency-database';

let race: RaceDatabase;

beforeAll(async () => {
  race = await openRaceDatabase();
});

afterAll(async () => {
  await race.close();
});

function describeError(error: unknown): string {
  const cause = typeof error === 'object' && error !== null && 'cause' in error ? error.cause : error;
  return cause instanceof Error ? cause.message : String(cause);
}

describe('delete_data racing a staff step on an open intake', () => {
  it('waits for the intake instead of deadlocking, then marks its upload for deletion', async () => {
    const account = await seedAccount(race.context);
    const request = await seedRequest(race.context, account, { status: 'canceled' });
    const staff = generateStaff({ accessSubject: 'local-dev:race@example.com' }, race.context.rng);
    await insertGeneratedRow(race.context.sql, staffTable, staff);
    await insertGeneratedRow(race.context.sql, staffRolesTable, generateStaffRole({ staffID: staff.id, role: 'receiver' }, race.context.rng));
    const pickup = generatePickup({ staffID: staff.id }, race.context.rng);
    await insertGeneratedRow(race.context.sql, pickupsTable, pickup);
    const intake = generateIntake({ pickupID: pickup.id, receivedBy: staff.id, scanPageCount: 1 }, race.context.rng);
    await insertGeneratedRow(race.context.sql, intakesTable, intake);
    await insertGeneratedRow(race.context.sql, intakePagesTable, generateIntakePage({ intakeID: intake.id, requestID: request.requestID, scanPage: 1 }, race.context.rng));

    let deleteSettled = false;
    let deletion: Promise<string | null> = Promise.resolve(null);
    let bound = 'not run';
    await race.openDatabase('pfp_staff_login').transaction(async (tx) => {
      await tx.execute(sql`set local role pfp_staff`);
      await tx.execute(sql`select set_config('pfp.staff_subject', ${staff.accessSubject}, true)`);
      await tx.execute(sql`select * from staff_intake_read(${intake.id})`);
      deletion = race.callAs({ login: 'pfp_app_login', apiKeyHMAC: account.testKey.hmac, text: 'select * from request_delete_data($1)', params: [request.requestID] }).finally(() => {
        deleteSettled = true;
      });
      await waitForLockWait(race, () => deleteSettled);
      bound = await tx.execute(sql`select staff_request_bind(${intake.id}, ${request.requestID})`).then(() => 'bound', describeError);
    });

    expect([bound, await deletion]).toEqual(['bound', null]);
    expect(await race.owner('select upload_delete_due is not null as due from intakes where id = $1', [intake.id])).toEqual([{ due: true }]);
  });
});
