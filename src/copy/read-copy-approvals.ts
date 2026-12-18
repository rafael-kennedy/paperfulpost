// Copy approval records (conventions rule 32, plan 0003). Rafael approves
// a string in the copy review page; `pnpm copy:sync` writes the text to
// copy-drafts.json and a record here with the text's SHA-256. A key is
// approved only while its draft still hashes to the recorded value, so
// any later edit to the text voids the approval. Build-time code (Node).
import { createHash } from 'node:crypto';
import approvals from '@/copy/copy-approvals.json';
import drafts from '@/copy/copy-drafts.json';

// basis 'tacit': Claude approved a low-impact string under Rafael's
// standing instruction (2026-12-18 22:14 UTC: "Give tacit approval to
// anything that seems uncontroversial and low impact"). The review page
// shows these apart from his own approvals, and he can override any.
export type CopyApproval = { readonly sha256: string; readonly approvedAt: string; readonly basis?: string | undefined };

export type CopyApprovals = { readonly en: Readonly<Record<string, CopyApproval>> };

export function hashCopy(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// Keys whose current draft matches its approval record. A placeholder is
// never approved, whatever the record says.
export function listApprovedCopyKeys(
  records: CopyApprovals = approvals,
  current: Readonly<Record<string, string>> = drafts.en,
): ReadonlySet<string> {
  const approved = new Set<string>();
  for (const [key, record] of Object.entries(records.en)) {
    const text = current[key];
    if (text !== undefined && !text.includes('[Placeholder') && hashCopy(text) === record.sha256) approved.add(key);
  }
  return approved;
}
