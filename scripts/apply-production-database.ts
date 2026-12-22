// pnpm production:migrate: the deploy's database step alone, for a
// migration that must land before a deploy. Takes the restore point (a
// Neon branch with no compute, gone in 7 days), then applies roles,
// migrations and definitions as the owner. Prints migration names only.
// Creates no login; pnpm production:provision does that.
import { createSnapshotBranch, deleteExpiredSnapshots, migrateProductionDatabase } from './production-database.ts';
import { openOwnerDatabase, readOwnerNeon, readOwnerURL } from './production-owner-deps.ts';
import { describeStop, refuseOutsideOwnerMachine, runCommand, stopScript } from './production-terminal.ts';

refuseOutsideOwnerMachine('pnpm production:migrate');
readOwnerURL();
const print = (line: string) => { console.log(line); };
try {
  const head = await runCommand('git', ['rev-parse', 'HEAD']);
  if (head.code !== 0) stopScript('git rev-parse HEAD failed; run from the repository.');
  const neon = readOwnerNeon();
  const deps = { neon, now: () => new Date(), sleep: async (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }) };
  await deleteExpiredSnapshots(deps, print);
  const snapshot = await createSnapshotBranch(deps, head.stdout.trim());
  print(`Restore point: Neon branch ${snapshot.name} (removed by Neon in 7 days).`);
  const database = await openOwnerDatabase();
  try {
    await migrateProductionDatabase(database.runner, print);
  } finally {
    await database.close();
  }
} catch (error) {
  console.error(`The migration stopped: ${describeStop(error)}`);
  process.exitCode = 1;
}
