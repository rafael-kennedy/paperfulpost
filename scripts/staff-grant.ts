// pnpm staff:grant <email> <role> [--rebind] [--production]: grants a
// staff role from the command line, before any admin can use the console
// (the first admin), or to recover one. Creates the staff row, unbound, when no
// enabled row has the email; the member's first sign-in binds it. Writes
// the grant's audit event with no granter. With --rebind it also clears
// the sign-in the row is bound to, so the next one binds again: the way
// back in for a sole admin whose GitHub account changed.
//
// Locally it uses the local superuser. With --production it uses
// NEON_OWNER_URL from Rafael's shell (the owner connection, as the
// deploy's migrations do), and nothing else ever runs it there.
// Either way the grant runs as definer_owner, through
// app_staff_grant_role, so it follows the same rules as the console's.
import pg from 'pg';
import { STAFF_ROLES } from '@/staff/staff-shared';
import { LOCAL_DATABASE_NAME, readSuperuserURL } from './open-local-database.ts';
import { refuseOutsideOwnerMachine } from './production-terminal.ts';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const PRODUCTION_FLAG = '--production';
const REBIND_FLAG = '--rebind';
const production = process.argv.includes(PRODUCTION_FLAG);
const [email, rawRole] = process.argv.slice(2).filter((arg) => arg !== PRODUCTION_FLAG && arg !== REBIND_FLAG);
if (email === undefined || rawRole === undefined) fail('Usage: pnpm staff:grant <email> <role> [--rebind] [--production]');
const role = STAFF_ROLES.find((candidate) => candidate === rawRole) ?? fail(`The role must be one of ${STAFF_ROLES.join(', ')}.`);

function readConnectionString(): string {
  if (!production) return readSuperuserURL(LOCAL_DATABASE_NAME);
  refuseOutsideOwnerMachine('pnpm staff:grant --production');
  return process.env['NEON_OWNER_URL'] ?? fail('Set NEON_OWNER_URL in this shell to run with --production.');
}

const client = new pg.Client({ connectionString: readConnectionString() });
await client.connect();
try {
  await client.query('begin');
  await client.query('set local role definer_owner');
  const result = await client.query<{ staff_id: string; granted: boolean }>('select * from app_staff_grant_role($1, $2, null)', [email, role]);
  const row = result.rows[0];
  if (process.argv.includes(REBIND_FLAG)) await client.query('select app_staff_clear_subject($1)', [row?.staff_id]);
  await client.query('commit');
  console.log(row?.granted === true ? `Granted ${role} to ${row.staff_id}.` : `${String(row?.staff_id)} already holds ${role}.`);
} catch (error) {
  await client.query('rollback').catch(() => undefined);
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await client.end();
}
