// Node-only. The production database steps the provisioning and deploy
// scripts share: the restore-point branch, the migration run, and the
// Worker logins with their Hyperdrive configs. Nothing here prints a query
// result; migration names and resource names only.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { applyDatabase, applyRoles, readMigrationTags, type SQLRunner } from '@/database/apply-database';
import { encodeBase64, generateRandomToken } from '@/crypto/crypto-contract';
import type { CloudflareAPI, HyperdriveOrigin, NeonAPI, NeonBranch } from './production-apis.ts';
import { stopScript } from './production-terminal.ts';

export const SNAPSHOT_PREFIX = 'pre-migrate-';
export const SNAPSHOT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export type Printer = (line: string) => void;

export async function listPendingMigrations(runner: SQLRunner): Promise<string[]> {
  const [table] = await runner.query<{ present: boolean }>("select to_regclass('public.__migrations') is not null as present");
  const applied = table?.present === true ? new Set((await runner.query<{ tag: string }>('select tag from __migrations')).map((row) => row.tag)) : new Set<string>();
  return (await readMigrationTags()).filter((tag) => !applied.has(tag));
}

export async function countAppliedMigrations(runner: SQLRunner): Promise<number> {
  return (await readMigrationTags()).length - (await listPendingMigrations(runner)).length;
}

// The owner that runs migrations hands definer functions to definer_owner.
// A CREATEROLE owner that is not a superuser (Neon's) holds the roles it
// made with admin option but, on Postgres 16, not always the right to act
// as them, and a new owner needs CREATE on the schema at the moment of the
// change. The schema grant lasts only for the apply.
async function letOwnerActAsDefiner(runner: SQLRunner): Promise<void> {
  await runner.exec(`
    do $$
    begin
      if not pg_has_role(current_user, 'definer_owner', 'SET') then
        execute format('grant definer_owner to %I with set true, inherit false', current_user);
      end if;
    end
    $$;
    grant create on schema public to definer_owner;
  `);
}

// Roles, migrations and definitions, as the owner. Prints the names of the
// migrations it is about to apply.
export async function migrateProductionDatabase(runner: SQLRunner, print: Printer): Promise<void> {
  await applyRoles(runner, { local: false });
  await letOwnerActAsDefiner(runner);
  const pending = await listPendingMigrations(runner);
  print(pending.length === 0 ? 'No migrations to apply; refreshing definitions.' : `Applying migrations: ${pending.join(', ')}`);
  try {
    await applyDatabase(runner, { local: false });
  } finally {
    await runner.exec('revoke create on schema public from definer_owner');
  }
}

type SnapshotDeps = { readonly neon: NeonAPI; readonly now: () => Date; readonly sleep: (ms: number) => Promise<void> };

// The restore point before a migration: a branch with no compute that Neon
// deletes on its own after 7 days. Waits until the branch is ready, so the
// migration cannot start before the copy point is fixed.
export async function createSnapshotBranch(deps: SnapshotDeps, commit: string): Promise<NeonBranch> {
  const name = `${SNAPSHOT_PREFIX}${commit.slice(0, 7)}`;
  const existing = (await deps.neon.listBranches()).find((branch) => branch.name === name);
  if (existing !== undefined) return existing;
  const branch = await deps.neon.createBranch(name, new Date(deps.now().getTime() + SNAPSHOT_LIFETIME_MS));
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if ((await deps.neon.readBranch(branch.id)).current_state === 'ready') return branch;
    await deps.sleep(2000);
  }
  return stopScript(`Neon branch ${name} was not ready after two minutes; nothing was migrated.`);
}

// Deletes every restore point past its 7 days, so no copy of production
// data outlives the window even if Neon's own expiry did not run.
export async function deleteExpiredSnapshots(deps: Pick<SnapshotDeps, 'neon' | 'now'>, print: Printer): Promise<void> {
  const cutoff = deps.now().getTime() - SNAPSHOT_LIFETIME_MS;
  for (const branch of await deps.neon.listBranches()) {
    if (!branch.name.startsWith(SNAPSHOT_PREFIX) || Date.parse(branch.created_at) > cutoff) continue;
    await deps.neon.deleteBranch(branch.id);
    print(`Deleted expired restore point ${branch.name}.`);
  }
}

// The value Postgres stores for a SCRAM-SHA-256 password (RFC 5802 and
// 7677). Sending this instead of the password keeps the password itself
// out of the server's statement log.
export function computeSCRAMVerifier(password: string, salt: Uint8Array, iterations = 4096): string {
  const salted = pbkdf2Sync(password.normalize('NFKC'), salt, iterations, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest('base64');
  const serverKey = createHmac('sha256', salted).update('Server Key').digest('base64');
  return `SCRAM-SHA-256$${String(iterations)}:${encodeBase64(salt)}$${storedKey}:${serverKey}`;
}

const LOGIN_NAME = /^pfp_[a-z_]+_login$/u;

function readRoleOfLogin(login: string): string {
  if (!LOGIN_NAME.test(login)) return stopScript(`${login} is not a pfp_<role>_login name.`);
  return login.slice(0, -'_login'.length);
}

// Creates the login in its role, or gives an existing one a new password.
async function setLoginPassword(runner: SQLRunner, login: string, password: string): Promise<void> {
  const role = readRoleOfLogin(login);
  const verifier = computeSCRAMVerifier(password, randomBytes(16));
  // Names match LOGIN_NAME and the verifier is base64 with $ and :, so
  // neither needs quoting beyond this.
  const statement = await loginExists(runner, login)
    ? `alter role ${login} with login password '${verifier}'`
    : `create role ${login} login password '${verifier}' in role ${role}`;
  await runner.exec(statement);
}

async function loginExists(runner: SQLRunner, login: string): Promise<boolean> {
  const [found] = await runner.query<{ present: boolean }>('select exists (select 1 from pg_roles where rolname = $1) as present', [login]);
  return found?.present === true;
}

// Where Hyperdrive and the admin login connect: the owner URL's host,
// direct rather than through Neon's pooler, since Hyperdrive pools itself.
export function readDatabaseOrigin(ownerURL: string): Omit<HyperdriveOrigin, 'user' | 'password'> {
  const url = new URL(ownerURL);
  const database = decodeURIComponent(url.pathname.replace(/^\//u, ''));
  if (database === '') return stopScript('NEON_OWNER_URL names no database.');
  return { host: url.hostname.replace(/-pooler(?=\.)/u, ''), port: url.port === '' ? 5432 : Number(url.port), database };
}

type LoginDeps = {
  readonly runner: SQLRunner;
  readonly cloudflare: CloudflareAPI;
  readonly ownerURL: string;
  readonly print: Printer;
};

// One login and one Hyperdrive config (named for the login) per Worker
// login. A login whose config already exists keeps its password; any
// other gets a fresh one, generated here and sent only in the Hyperdrive
// request body. Returns each config's ID by login name.
export async function provisionWorkerLogins(deps: LoginDeps, logins: readonly string[]): Promise<Record<string, string>> {
  const origin = readDatabaseOrigin(deps.ownerURL);
  const configs = await deps.cloudflare.listHyperdriveConfigs();
  const resolved: Record<string, string> = {};
  for (const login of logins) {
    const config = configs.find((entry) => entry.name === login);
    if (config !== undefined && await loginExists(deps.runner, login)) {
      if (config.caching?.disabled !== true) await deps.cloudflare.updateHyperdriveConfig(config.id, null);
      resolved[login] = config.id;
      deps.print(`Login ${login} and its Hyperdrive config exist.`);
      continue;
    }
    const password = generateRandomToken();
    await setLoginPassword(deps.runner, login, password);
    const target = { ...origin, user: login, password };
    if (config === undefined) {
      resolved[login] = (await deps.cloudflare.createHyperdriveConfig(login, target)).id;
    } else {
      await deps.cloudflare.updateHyperdriveConfig(config.id, target);
      resolved[login] = config.id;
    }
    deps.print(`Login ${login} is set and its Hyperdrive config points at it.`);
  }
  return resolved;
}

export const ADMIN_LOGIN = 'pfp_admin_login';

// The production admin command's login. Its URL is shown once, here, for
// the owner's password manager, and never stored. An existing login is
// left alone unless `renew` is set.
export async function provisionAdminLogin(deps: Omit<LoginDeps, 'cloudflare'>, renew: boolean): Promise<void> {
  if (await loginExists(deps.runner, ADMIN_LOGIN) && !renew) {
    deps.print(`Login ${ADMIN_LOGIN} exists; its URL was shown when it was made. Run again with --renew-admin-url for a new one.`);
    return;
  }
  const password = generateRandomToken();
  await setLoginPassword(deps.runner, ADMIN_LOGIN, password);
  const origin = readDatabaseOrigin(deps.ownerURL);
  const url = `postgresql://${ADMIN_LOGIN}:${password}@${origin.host}:${String(origin.port)}/${encodeURIComponent(origin.database)}?sslmode=require`;
  deps.print(`Save this in your password manager as PFP_ADMIN_URL. It is shown once:\n\n  ${url}\n`);
}

// Session limits for every Worker login; runs after the logins exist.
export async function applyLoginSessionLimits(runner: SQLRunner): Promise<void> {
  await runner.exec(await readFile(new URL('../src/database/bound-login-sessions.sql', import.meta.url), 'utf8'));
}
