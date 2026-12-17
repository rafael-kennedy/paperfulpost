import { describe, expect, it } from 'vitest';
import { hashCopy, listApprovedCopyKeys } from '@/copy/read-copy-approvals';

describe('listApprovedCopyKeys', () => {
  it('approves a key only while its text matches the recorded hash', () => {
    const records = { en: {
      KEY_A: { sha256: hashCopy('Pay per page'), approvedAt: '2026-12-17' },
      KEY_B: { sha256: hashCopy('Old text'), approvedAt: '2026-12-17' },
      KEY_C: { sha256: hashCopy('[Placeholder: hint]'), approvedAt: '2026-12-17' },
    } };
    const approved = listApprovedCopyKeys(records, { KEY_A: 'Pay per page', KEY_B: 'Edited text', KEY_C: '[Placeholder: hint]' });
    expect([...approved]).toEqual(['KEY_A']);
  });
});
