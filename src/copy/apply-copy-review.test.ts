import { describe, expect, it } from 'vitest';
import { applyCopyReview } from '@/copy/apply-copy-review';
import { hashCopy } from '@/copy/read-copy-approvals';

describe('applyCopyReview', () => {
  const drafts = { KEY_A: 'Proposal', KEY_B: 'Sent by {account}', KEY_C: 'Kept', KEY_D: '[Placeholder: x]' };
  const approvals = { KEY_C: { sha256: hashCopy('Kept'), approvedAt: '2026-12-01' } };

  it('writes approved and edited text, records approvals, and skips broken variables', () => {
    const result = applyCopyReview({ review: {
      KEY_A: { text: 'Rafael text', status: 'approved', at: '2026-12-18T09:00:00Z' },
      KEY_B: { text: 'From {sender}', status: 'edited' },
      KEY_C: { text: 'Kept', status: 'note' },
      KEY_D: { text: '[Placeholder: x]', status: 'approved' },
    }, drafts, approvals, day: '2026-12-17' });
    expect(result.drafts).toEqual({ ...drafts, KEY_A: 'Rafael text' });
    expect(result.approvals).toEqual({ KEY_A: { sha256: hashCopy('Rafael text'), approvedAt: '2026-12-18' } });
    expect(result.skipped).toHaveLength(2);
  });
});
