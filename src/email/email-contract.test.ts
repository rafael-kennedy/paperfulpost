// Outbound email and its budgets. Breaks when strangers can spend signer
// email or one source the whole auth budget, when one account can spend
// another's signer email, when a caller's text reaches an email as markup
// or as a link, when a link leaves our origin, or when a deployed Worker
// could send any way but the EMAIL binding.
import { describe, expect, it } from 'vitest';
import { takeSpendSlot } from '@/billing/billing-contract';
import {
  createCapturingEmailProvider, readEmailProvider, renderEmail, sendBudgetedEmail, type BudgetedEmailDeps, type EmailBudget,
} from '@/email/email-contract';
import { ALERT_AUTH_EMAIL_BUDGET, type AlertCode } from '@/ops-alerts/ops-alerts-shared';
import { useTestApp } from '@/test-utils/setup-app';

const app = useTestApp();

const APP_ORIGIN = 'https://app.paperfulpost.test';

function createSender() {
  const provider = createCapturingEmailProvider();
  const alerts: AlertCode[] = [];
  const deps: BudgetedEmailDeps = {
    provider,
    takeSlot: async (slot) => app.db.transaction(async (tx) => takeSpendSlot(tx, slot)),
    alertOperator: async (code) => alerts.push(code),
  };
  const send = async (budget: EmailBudget) =>
    sendBudgetedEmail(deps, budget, { to: 'user@example.com', ...renderEmail({ template: 'EMAIL_CHANGED_NOTICE' }) });
  return { send, sent: provider.sent, alerts };
}

const auth: EmailBudget = { kind: 'auth', allowConnection: async () => true };

describe('sendBudgetedEmail', () => {
  it('keeps auth mail and each account\'s signer mail on separate budgets', async () => {
    await app.sql('update platform_settings set auth_emails_daily_global = 2, signer_emails_monthly_account_test = 1 where id = 1');
    const { send, sent, alerts } = createSender();
    expect([await send(auth), await send(auth), await send(auth)]).toEqual(['sent', 'sent', 'budget_exhausted']);
    expect(alerts).toEqual([ALERT_AUTH_EMAIL_BUDGET]);
    const first: EmailBudget = { kind: 'signer', accountID: 'acct_first', mode: 'test' };
    expect([await send(first), await send(first)]).toEqual(['sent', 'account_limited']);
    expect(await send({ kind: 'signer', accountID: 'acct_second', mode: 'test' })).toBe('sent');
    expect(sent).toHaveLength(4);
  });

  it('spends nothing for a connection over its limit', async () => {
    const { send, sent } = createSender();
    expect(await send({ kind: 'auth', allowConnection: async () => false })).toBe('connection_limited');
    expect([sent.length, await app.sql('select used from spend_counters')]).toEqual([0, []]);
  });
});

describe('renderEmail', () => {
  it('escapes every value, keeps it on one line, and makes an anchor of our link only', () => {
    const rendered = renderEmail({ template: 'EMAIL_OPERATOR_ALERT', code: '<a href="https://evil.example">x</a>', time: 't\nClick', ids: 'a&b' });
    expect(rendered.html).not.toContain('<a');
    expect(rendered.html).toContain('&lt;a href=&quot;https://evil.example&quot;&gt;');
    expect(rendered.text).toContain('Time: t Click');
    const linked = renderEmail({ template: 'EMAIL_RESET_PASSWORD', link: `${APP_ORIGIN}/auth/reset#token=a"b` }, APP_ORIGIN);
    expect(linked.html).toContain(`<a href="${APP_ORIGIN}/auth/reset#token=a&quot;b">`);
  });

  it('refuses a link off our origin', () => {
    for (const link of ['https://evil.example/reset', `${APP_ORIGIN}.evil.example/`, 'javascript:alert(1)']) {
      expect(() => renderEmail({ template: 'EMAIL_SIGN_UP_LINK', link }, APP_ORIGIN)).toThrow('ERR_CONFIG_INVALID');
    }
  });
});

describe('readEmailProvider', () => {
  const unused = async (): Promise<Response> => new Response('ok');
  const email = { to: 'user@example.com', ...renderEmail({ template: 'EMAIL_CHANGED_NOTICE' }) };

  it('sends in production through the binding only, from our address', async () => {
    const messages: unknown[] = [];
    const fetched: Request[] = [];
    const fetcher = async (request: Request) => {
      fetched.push(request);
      return new Response('ok');
    };
    const env = { APP_ENV: 'production', DEV_MAILBOX_ORIGIN: 'http://localhost:8790' };
    expect(() => readEmailProvider(env, fetcher)).toThrow('ERR_CONFIG_INVALID');
    await readEmailProvider({ ...env, EMAIL: { send: async (message: unknown) => messages.push(message) } }, fetcher).send(email);
    expect(messages).toEqual([{ from: 'no-reply@paperfulpost.com', to: email.to, subject: email.subject, text: email.text, html: email.html }]);
    expect(fetched).toEqual([]);
  });

  it('posts local mail to a localhost mailbox and nowhere else', async () => {
    const fetched: string[] = [];
    await readEmailProvider({ APP_ENV: 'local', DEV_MAILBOX_ORIGIN: 'http://localhost:8790' }, async (request) => {
      fetched.push(request.url);
      return new Response('ok');
    }).send(email);
    expect(fetched).toEqual(['http://localhost:8790/mail']);
    expect(() => readEmailProvider({ APP_ENV: 'local', DEV_MAILBOX_ORIGIN: 'https://mail.example.com' }, unused)).toThrow('ERR_CONFIG_INVALID');
  });
});
