// Applies Rafael's copy review (the copy review page's saved entries) to
// the drafts and approval records (plan 0003). An edited or approved entry
// replaces its draft; an approved one gets a record with the text's hash;
// any other status drops an existing record. An entry whose {name}
// variables differ from the draft's is skipped, since the code fills
// them in and a missing one would show as a literal.
import { z } from 'zod';
import { hashCopy, type CopyApproval } from '@/copy/read-copy-approvals';

export const copyReviewSchema = z.record(z.string(), z.object({
  text: z.string(),
  status: z.enum(['proposed', 'note', 'edited', 'approved']),
  at: z.string().optional(),
}));

export type CopyReview = z.infer<typeof copyReviewSchema>;
type CopyReviewEntry = CopyReview[string];

export type CopyReviewResult = {
  readonly drafts: Record<string, string>;
  readonly approvals: Record<string, CopyApproval>;
  readonly changed: readonly string[];
  readonly approved: readonly string[];
  readonly skipped: readonly string[];
};

function variablesOf(text: string): string {
  return [...text.matchAll(/\{([a-z]+)\}/gu)].map((found) => found[1]).sort().join(',');
}

function skipReason(key: string, entry: CopyReviewEntry, draft: string | undefined): string | undefined {
  if (draft === undefined) return `${key}: no such key`;
  if (variablesOf(entry.text) !== variablesOf(draft)) return `${key}: variables {${variablesOf(entry.text)}} differ from {${variablesOf(draft)}}`;
  if (entry.status === 'approved' && entry.text.includes('[Placeholder')) return `${key}: a placeholder cannot be approved`;
  return undefined;
}

export function applyCopyReview(input: {
  readonly review: CopyReview;
  readonly drafts: Readonly<Record<string, string>>;
  readonly approvals: Readonly<Record<string, CopyApproval>>;
  readonly day: string;
}): CopyReviewResult {
  const drafts = { ...input.drafts };
  const approvals = new Map(Object.entries(input.approvals));
  const changed: string[] = [];
  const approved: string[] = [];
  const skipped: string[] = [];
  for (const [key, entry] of Object.entries(input.review)) {
    const reason = skipReason(key, entry, input.drafts[key]);
    if (reason !== undefined) {
      skipped.push(reason);
      continue;
    }
    if ((entry.status === 'edited' || entry.status === 'approved') && entry.text !== input.drafts[key]) {
      drafts[key] = entry.text;
      changed.push(key);
    }
    if (entry.status === 'approved') {
      approvals.set(key, { sha256: hashCopy(entry.text), approvedAt: entry.at?.slice(0, 10) ?? input.day });
      approved.push(key);
    } else {
      approvals.delete(key);
    }
  }
  return { drafts, approvals: Object.fromEntries([...approvals].sort(([a], [b]) => a.localeCompare(b))), changed, approved, skipped };
}
