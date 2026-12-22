// pnpm site:build (plan 0003). Bundled by vite.site.config.ts so the CSS
// goes through Tailwind and the .tsx view compiles; run from the repo
// root. A preview goes to dist-site-preview/; --production writes
// dist-site/, which workers/site deploys, and refuses unapproved copy.
import css from '@/site/site-styles.css?inline';
import { listApprovedCopyKeys } from '@/copy/read-copy-approvals';
import { writeSite } from '@/site/write-site';

const production = process.argv.includes('--production');
const outDirectory = production ? 'dist-site' : 'dist-site-preview';
const result = await writeSite({
  outDirectory,
  css,
  day: new Date().toISOString().slice(0, 10),
  docsDirectory: 'dist-docs',
  approvedCopyKeys: listApprovedCopyKeys(),
  production,
});
if (result.refused) {
  console.error(`site:build --production refused: ${String(result.unapprovedKeys.length)} copy keys have no approval record (conventions rule 32).`);
  process.exit(1);
}
if (result.brokenLinks.length > 0) {
  console.error(`Broken internal links:\n${result.brokenLinks.join('\n')}`);
  process.exit(1);
}
console.log(`Built ${outDirectory}/ with ${String(result.pages.length)} pages; ${String(result.unapprovedKeys.length)} copy keys await approval.`);
