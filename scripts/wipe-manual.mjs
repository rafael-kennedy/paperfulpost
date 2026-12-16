// pnpm manual:wipe (plan 0002, unit 5p, R4-7): deletes the manual path's
// local R2 and KV state, .wrangler/manual/, where a scan of a real
// signature uploaded through pnpm manual is kept. Run it before any agent
// session in this checkout.
import { rmSync } from 'node:fs';

rmSync('.wrangler/manual', { recursive: true, force: true });
console.log('Deleted .wrangler/manual/.');
