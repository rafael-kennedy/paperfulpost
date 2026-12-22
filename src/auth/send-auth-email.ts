// Every email the auth Worker sends, after its work committed: the auth
// budget (global, a slot taken as pfp_auth in its own transaction) and
// RL_AUTH_EMAIL_IP by connection, so strangers cannot spend the signer
// email budget or flood one inbox from one source.
import { takeSpendSlot } from '@/billing/billing-contract';
import { renderEmail, sendBudgetedEmail, type EmailContent, type EmailOutcome } from '@/email/email-contract';
import { RATE_LIMIT_RULES } from '@/rate-limits/rate-limits-contract';
import { runAuthTransaction, type AuthDeps } from '@/auth/auth-context';

type AuthEmailDeps = Pick<AuthDeps, 'appOrigin' | 'database' | 'clock' | 'email' | 'rateLimiter' | 'alertOperator'>;

export async function sendAuthEmail(deps: AuthEmailDeps, message: { readonly to: string; readonly ip: string; readonly content: EmailContent }): Promise<EmailOutcome> {
  const rendered = renderEmail(message.content, deps.appOrigin);
  return sendBudgetedEmail(
    {
      provider: deps.email,
      takeSlot: async (slot) => runAuthTransaction(deps, async (tx) => takeSpendSlot(tx, slot)),
      alertOperator: deps.alertOperator,
    },
    { kind: 'auth', allowConnection: async () => deps.rateLimiter.check(RATE_LIMIT_RULES.RL_AUTH_EMAIL_IP, message.ip) },
    { to: message.to, ...rendered },
  );
}
