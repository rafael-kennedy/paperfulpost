// pnpm copy:sync <review.json> (plan 0003): applies an export of the copy
// review page's saved entries, { KEY: { text, status, at } }, to
// src/copy/copy-drafts.json and src/copy/copy-approvals.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { applyCopyReview, copyReviewSchema } from '@/copy/apply-copy-review';

const reviewPath = process.argv[2];
if (reviewPath === undefined) {
  console.error('Usage: pnpm copy:sync <review.json>');
  process.exit(1);
}
const draftsPath = 'src/copy/copy-drafts.json';
const approvalsPath = 'src/copy/copy-approvals.json';
const drafts = z.object({ en: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(draftsPath, 'utf8')));
const approvals = z.object({ en: z.record(z.string(), z.object({ sha256: z.string(), approvedAt: z.string(), basis: z.string().optional() })) }).parse(JSON.parse(readFileSync(approvalsPath, 'utf8')));
const review = copyReviewSchema.parse(JSON.parse(readFileSync(reviewPath, 'utf8')));
const result = applyCopyReview({ review, drafts: drafts.en, approvals: approvals.en, day: new Date().toISOString().slice(0, 10) });
writeFileSync(draftsPath, `${JSON.stringify({ en: result.drafts }, null, 2)}\n`);
writeFileSync(approvalsPath, `${JSON.stringify({ en: result.approvals }, null, 2)}\n`);
console.log(`${String(result.changed.length)} drafts changed, ${String(result.approved.length)} approved, ${String(Object.keys(result.approvals).length)} approval records in all.`);
for (const line of result.skipped) console.log(`Skipped ${line}`);
