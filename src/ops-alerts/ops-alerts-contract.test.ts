// Operator alerts. Breaks when a repeating failure floods the inbox, when
// an alert stops after its first hour, or when a name or address given as
// an ID reaches the email.
import { describe, expect, it } from 'vitest';
import { createTestClock, MINUTE } from '@/clock/clock-contract';
import { createCapturingEmailProvider } from '@/email/email-contract';
import { createMemoryMarkerStore } from '@/events/events-contract';
import { sendOperatorAlert } from '@/ops-alerts/ops-alerts-contract';
import { ALERT_SIGNER_EMAIL_BUDGET, ALERT_STAFF_ADMIN_BOUND } from '@/ops-alerts/ops-alerts-shared';

describe('sendOperatorAlert', () => {
  it('sends one email per code per hour, holding IDs and counts only', async () => {
    const provider = createCapturingEmailProvider();
    const clock = createTestClock(new Date('2026-01-05T15:00:00Z'));
    const deps = { provider, store: createMemoryMarkerStore(), to: 'operator@example.com', clock };

    expect(await sendOperatorAlert(deps, ALERT_STAFF_ADMIN_BOUND, { staffID: 'stf_1', count: 2, who: 'Ana Example', at: 'ana@example.com' })).toBe(true);
    clock.advance(59 * MINUTE);
    expect(await sendOperatorAlert(deps, ALERT_STAFF_ADMIN_BOUND)).toBe(false);
    expect(await sendOperatorAlert(deps, ALERT_SIGNER_EMAIL_BUDGET)).toBe(true);
    clock.advance(MINUTE);
    expect(await sendOperatorAlert(deps, ALERT_STAFF_ADMIN_BOUND)).toBe(true);

    expect(provider.sent.map((email) => email.to)).toEqual(['operator@example.com', 'operator@example.com', 'operator@example.com']);
    expect(provider.sent[0]?.text).toContain('staffID=stf_1; count=2; who=[withheld]; at=[withheld]');
  });
});
