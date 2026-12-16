// pnpm manual:wipe (plan 0002, unit 5p, R4-7): deletes what a manual run
// kept, where a scan of a real signature and its signer's details may be:
// the local R2 and KV state in .wrangler/manual/, and the manual run's own
// database, paperfulpost_manual (verify-20, V20-10). Run it before any
// agent session in this checkout.
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import type pg from 'pg';
import { z } from 'zod';
import { openSuperuserClient } from './open-local-database.ts';

const manualDatabase = z.object({ MANUAL_DATABASE_NAME: z.string(), dropManualDatabase: z.function({ input: [z.custom<pg.Client>()], output: z.promise(z.void()) }) })
  .parse(createRequire(import.meta.url)('./manual-database.cjs'));

rmSync('.wrangler/manual', { recursive: true, force: true });
console.log('Deleted .wrangler/manual/.');
const admin = await openSuperuserClient('postgres');
try {
  await manualDatabase.dropManualDatabase(admin);
} finally {
  await admin.end();
}
console.log(`Dropped the database ${manualDatabase.MANUAL_DATABASE_NAME}.`);
