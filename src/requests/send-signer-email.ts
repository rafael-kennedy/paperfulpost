// The signer email of a delivery: "email" create. A live email goes to
// signer.email. A test email goes only to the account user's own verified
// address, marked [TEST] and naming the signer address it stands in for,
// so test mode can never send mail to anyone else. The signer link is in
// the body only, never the subject. Each email takes one slot of the
// signer email budget in the create's own transaction, so a spent budget
// refuses the create before it is charged and a create that rolls back
// gives its slot back.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import type { APIDeps } from '@/api-kit/api-context';
import { takeSpendSlot } from '@/billing/billing-contract';
import { readCopy } from '@/copy/copy-shared';
import { queryRows, type AppTransaction } from '@/database/database-contract';
import { renderEmail, type EmailContent } from '@/email/email-contract';
import { createAppError, createParamError } from '@/errors/app-error';
import { logDebugCause, logEvent, METRIC_EMAIL_REFUSED, METRIC_OUTBOUND_REFUSED } from '@/logging/logging-contract';
import { ALERT_SIGNER_EMAIL_BUDGET, ALERT_SIGNER_EMAIL_FAILED } from '@/ops-alerts/ops-alerts-shared';
import type { CreateRequestInput } from '@/requests/signature-request-schemas';

// What the email says about the caller, and the account user's own
// address, the one place a test email may go.
export type SignerEmailSender = { readonly business: string; readonly support: string | null; readonly ownEmail: string | null };

const senderRowSchema = z.object({ name: z.string(), support_contact: z.string().nullable(), own_email: z.string().nullable() });

// Read in the create's preflight, under the caller's own account.
export async function readSignerEmailSender(tx: AppTransaction, delivery: CreateRequestInput['delivery']): Promise<SignerEmailSender | null> {
  if (delivery !== 'email') return null;
  const rows = await queryRows(tx, sql`
    select a.name, a.support_contact, (select u.email from account_users u where u.account_id = a.id) as own_email
    from accounts a where a.id = app_current_account_id()`);
  const row = senderRowSchema.parse(rows[0]);
  return { business: row.name, support: row.support_contact, ownEmail: row.own_email };
}

// The email to send once the create commits, still without its link.
export type SignerEmailPlan = { readonly to: string; readonly content: Omit<Extract<EmailContent, { template: 'EMAIL_SIGNER_TEST' }>, 'link'> | Omit<Extract<EmailContent, { template: 'EMAIL_SIGNER' }>, 'link'> };

// checkRequestOptions has already required signer.email for this delivery.
// An account with no user (one made by the staff console) has no address
// a test email may go to, so its test email creates are refused.
export function planSignerEmail(sender: SignerEmailSender | null, request: { readonly mode: Mode; readonly signerEmail: string | undefined }): SignerEmailPlan | null {
  if (sender === null) return null;
  if (request.signerEmail === undefined) throw createParamError('ERR_PARAMETER_MISSING', 'signer.email');
  const common = { business: sender.business, support: sender.support ?? readCopy('COPY_EMAIL_SIGNER_SUPPORT_UNSET') };
  if (request.mode === 'live') return { to: request.signerEmail, content: { template: 'EMAIL_SIGNER', ...common } };
  if (sender.ownEmail === null) throw createParamError('ERR_FEATURE_UNAVAILABLE', 'delivery');
  return { to: sender.ownEmail, content: { template: 'EMAIL_SIGNER_TEST', ...common, signer: request.signerEmail } };
}

// Takes the account's and the service's signer email slot in the create's
// transaction, after the charge, so every transaction locks the balance
// before the counter. True when this take is due an alert.
export async function takeSignerEmailSlot(tx: AppTransaction, owner: { readonly accountID: string; readonly mode: Mode }): Promise<boolean> {
  const slot = await takeSpendSlot(tx, { kind: 'signer_email', accountID: owner.accountID, mode: owner.mode });
  if (slot.taken) return slot.alertDue;
  logEvent({ level: 'info', metric: METRIC_EMAIL_REFUSED, budget: 'signer', reason: slot.refusedBy === 'account' ? 'account_limited' : 'budget_exhausted' });
  logEvent({ level: 'info', metric: METRIC_OUTBOUND_REFUSED, budget: 'signer_email', reason: slot.refusedBy });
  throw createAppError('ERR_OUTBOUND_CAPACITY');
}

type SentEmail = { readonly plan: SignerEmailPlan; readonly signerURL: string; readonly requestID: string; readonly alertDue: boolean };

// After the commit. The request is created and charged whatever happens
// here, so a send the provider refuses is logged and alerted, not thrown.
export async function sendSignerEmail(deps: Pick<APIDeps, 'email' | 'origins' | 'alertOperator'>, sent: SentEmail): Promise<void> {
  if (sent.alertDue) await deps.alertOperator(ALERT_SIGNER_EMAIL_BUDGET, {});
  try {
    const rendered = renderEmail({ ...sent.plan.content, link: sent.signerURL }, deps.origins.app);
    await deps.email.send({ to: sent.plan.to, ...rendered });
  } catch (error) {
    logEvent({ level: 'error', code: 'ERR_INTERNAL', path: 'signer_email' });
    logDebugCause(error);
    await deps.alertOperator(ALERT_SIGNER_EMAIL_FAILED, { request: sent.requestID });
  }
}
