// pnpm site:build. Bundled by vite.site.config.ts so the CSS
// goes through Tailwind and the .tsx view compiles; run from the repo
// root. A preview goes to dist-site-preview/; --production writes
// dist-site/, which workers/site deploys, and refuses unapproved copy or a
// legal page with a blank effective date or mailing address.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import css from '@/site/site-styles.css?inline';
import { listApprovedCopyKeys } from '@/copy/read-copy-approvals';
import { readMailFromAddress } from '@/mail/mail-contract';
import { writeSite } from '@/site/write-site';
import { PENDING_PREFIX, readWorkerConfigs } from './production-config.ts';

const production = process.argv.includes('--production');
const outDirectory = production ? 'dist-site' : 'dist-site-preview';
const today = new Date().toISOString().slice(0, 10);

// The PO box Rafael gives once, at provisioning, as the api Worker's
// MAIL_FROM_ADDRESS: the same address the letters print.
async function readMailingAddress(): Promise<string | null> {
  const configs = await readWorkerConfigs(pathToFileURL(`${process.cwd()}/workers/`));
  const raw = configs.find((config) => config.folder === 'api')?.production?.vars['MAIL_FROM_ADDRESS'];
  if (raw === undefined || raw.startsWith(PENDING_PREFIX)) return null;
  const address = readMailFromAddress(raw);
  if (address === null) return null;
  return [address.line1, address.line2, address.city, `${address.state} ${address.postal_code}`].filter((part) => part !== undefined && part !== '').join(', ');
}

// '2026-12-30' as 'December 30, 2026'.
function formatEffectiveDate(day: string | null): string | null {
  return day === null ? null : new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
}

// The site's first production build prints today, which the deploy then
// records in src/site/site-launch.json; later builds keep that date.
const launch = z.object({ effectiveDate: z.string().nullable() }).parse(JSON.parse(await readFile('src/site/site-launch.json', 'utf8')));
// en-CA writes the local date as 2026-12-30: the owner's day, not UTC's.
const recorded = launch.effectiveDate ?? (production ? new Date().toLocaleDateString('en-CA') : null);
const result = await writeSite({
  outDirectory,
  css,
  day: today,
  docsDirectory: 'dist/docs',
  approvedCopyKeys: listApprovedCopyKeys(),
  production,
  legal: { effectiveDate: formatEffectiveDate(recorded), mailingAddress: await readMailingAddress() },
});
if (result.refused) {
  if (result.unapprovedKeys.length > 0) console.error(`site:build --production refused: ${String(result.unapprovedKeys.length)} copy keys have no approval record (conventions rule 32).`);
  if (result.missingFacts.includes('mailingAddress')) console.error('site:build --production refused: MAIL_FROM_ADDRESS is still pending, so the legal pages have no mailing address. pnpm production:provision asks for it.');
  process.exit(1);
}
if (result.brokenLinks.length > 0) {
  console.error(`Broken internal links:\n${result.brokenLinks.join('\n')}`);
  process.exit(1);
}
console.log(`Built ${outDirectory}/ with ${String(result.pages.length)} pages; ${String(result.unapprovedKeys.length)} copy keys await approval.`);
