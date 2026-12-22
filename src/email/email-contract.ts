// Transactional email: the templates, the providers and the spend budgets.
// Production sends through the Cloudflare send_email binding; local runs
// post to the mailbox of pnpm webhooks:receive; tests keep mail in memory.
// Every body is rendered from copy keys at send time and every value in it
// is escaped. The only link an email carries is one on our own origin.
import { z } from 'zod';
import type { Mode } from '@/accounts/accounts-shared';
import type { SpendKind, SpendSlot } from '@/billing/billing-contract';
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { hasMethods, readAppEnvName, readBinding, type WorkerEnv } from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { logEvent, METRIC_EMAIL_REFUSED } from '@/logging/logging-contract';
import { ALERT_AUTH_EMAIL_BUDGET, ALERT_SIGNER_EMAIL_BUDGET, type AlertCode } from '@/ops-alerts/ops-alerts-shared';

// The one sender address the send_email bindings allow.
const EMAIL_SENDER = 'no-reply@paperfulpost.com';

const EMAIL_TEMPLATES = {
  EMAIL_SIGN_UP_LINK: { subject: 'COPY_EMAIL_SIGN_UP_LINK_SUBJECT', body: 'COPY_EMAIL_SIGN_UP_LINK_BODY' },
  EMAIL_ACCOUNT_EXISTS: { subject: 'COPY_EMAIL_ACCOUNT_EXISTS_SUBJECT', body: 'COPY_EMAIL_ACCOUNT_EXISTS_BODY' },
  EMAIL_RESET_PASSWORD: { subject: 'COPY_EMAIL_RESET_PASSWORD_SUBJECT', body: 'COPY_EMAIL_RESET_PASSWORD_BODY' },
  EMAIL_CHANGE_CONFIRM: { subject: 'COPY_EMAIL_CHANGE_CONFIRM_SUBJECT', body: 'COPY_EMAIL_CHANGE_CONFIRM_BODY' },
  EMAIL_CHANGED_NOTICE: { subject: 'COPY_EMAIL_CHANGED_NOTICE_SUBJECT', body: 'COPY_EMAIL_CHANGED_NOTICE_BODY' },
  EMAIL_OPERATOR_ALERT: { subject: 'COPY_EMAIL_OPERATOR_ALERT_SUBJECT', body: 'COPY_EMAIL_OPERATOR_ALERT_BODY' },
  EMAIL_SIGNER: { subject: 'COPY_EMAIL_SIGNER_SUBJECT', body: 'COPY_EMAIL_SIGNER_BODY' },
  EMAIL_SIGNER_TEST: { subject: 'COPY_EMAIL_SIGNER_TEST_SUBJECT', body: 'COPY_EMAIL_SIGNER_TEST_BODY' },
} as const satisfies Record<string, { subject: CopyKey; body: CopyKey }>;

type EmailTemplateName = keyof typeof EMAIL_TEMPLATES;

export type EmailContent =
  | { readonly template: 'EMAIL_SIGN_UP_LINK' | 'EMAIL_ACCOUNT_EXISTS' | 'EMAIL_RESET_PASSWORD' | 'EMAIL_CHANGE_CONFIRM'; readonly link: string }
  | { readonly template: 'EMAIL_CHANGED_NOTICE' }
  | { readonly template: 'EMAIL_OPERATOR_ALERT'; readonly code: string; readonly time: string; readonly ids: string }
  // business and support are the caller's own text; signer is the
  // signer.email a test email stands in for.
  | { readonly template: 'EMAIL_SIGNER'; readonly link: string; readonly business: string; readonly support: string }
  | { readonly template: 'EMAIL_SIGNER_TEST'; readonly link: string; readonly business: string; readonly support: string; readonly signer: string };

type RenderedEmail = { readonly subject: string; readonly text: string; readonly html: string; readonly template: EmailTemplateName };

export type OutboundEmail = RenderedEmail & { readonly to: string };

export type EmailProvider = { readonly send: (email: OutboundEmail) => Promise<void> };

// A value never starts a new line, so one that a user typed cannot add
// lines of its own to a message.
function flattenValue(value: string): string {
  return value.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ');
}

const HTML_ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHTML(text: string): string {
  return text.replace(/[&<>"']/gu, (character) => HTML_ENTITIES[character] ?? character);
}

function readValues(content: EmailContent, linkOrigin: string | undefined): Readonly<Record<string, string>> {
  const values = Object.fromEntries(Object.entries(content).map(([name, value]) => [name, flattenValue(value)]));
  if ('link' in content && URL.parse(content.link)?.origin !== linkOrigin) throw createAppError('ERR_CONFIG_INVALID');
  return values;
}

// The HTML body: the draft with every part escaped, and {link} as the one
// anchor.
function renderHTML(draft: string, values: Readonly<Record<string, string>>): string {
  const parts = draft.split(/\{([a-z]+)\}/u).map((part, index) => {
    if (index % 2 === 0) return escapeHTML(part);
    const value = escapeHTML(values[part] ?? `{${part}}`);
    return part === 'link' ? `<a href="${value}">${value}</a>` : value;
  });
  return `<p>${parts.join('').replaceAll('\n', '<br>')}</p>`;
}

// linkOrigin is the app origin; content with a link elsewhere is refused.
export function renderEmail(content: EmailContent, linkOrigin?: string): RenderedEmail {
  const keys = EMAIL_TEMPLATES[content.template];
  const values = readValues(content, linkOrigin);
  return {
    template: content.template,
    subject: readCopy(keys.subject, values),
    text: readCopy(keys.body, values),
    html: renderHTML(readCopy(keys.body), values),
  };
}

export function createCapturingEmailProvider(): EmailProvider & { readonly sent: OutboundEmail[] } {
  const sent: OutboundEmail[] = [];
  return {
    sent,
    send: async (email) => {
      sent.push(email);
    },
  };
}

// The local mailbox (scripts/webhook-receiver.ts, GET /mail). Only a
// localhost origin is taken, so no setting can send mail off the machine.
function createLocalMailboxProvider(origin: unknown, fetcher: (request: Request) => Promise<Response>): EmailProvider {
  const parsed = z.url({ hostname: /^(localhost|127\.0\.0\.1)$/u }).safeParse(origin);
  if (!parsed.success) throw createAppError('ERR_CONFIG_INVALID');
  return {
    send: async (email) => {
      const response = await fetcher(new Request(new URL('/mail', parsed.data), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(email),
      }));
      if (!response.ok) throw createAppError('ERR_INTERNAL');
    },
  };
}

type SendEmailBinding = {
  send: (message: { from: string; to: string; subject: string; text: string; html: string }) => Promise<unknown>;
};

function createCloudflareEmailProvider(binding: SendEmailBinding, from: string): EmailProvider {
  return {
    send: async ({ to, subject, text, html }) => {
      try {
        await binding.send({ from, to, subject, text, html });
      } catch {
        // The binding's error can quote the address, so it is not kept.
        throw createAppError('ERR_INTERNAL');
      }
    },
  };
}

// A Worker's provider, chosen by APP_ENV. Production needs the EMAIL
// binding and has no other way to send.
export function readEmailProvider(env: WorkerEnv, fetcher: (request: Request) => Promise<Response>): EmailProvider {
  switch (readAppEnvName(env['APP_ENV'])) {
    case 'production': {
      const from = z.email().safeParse(env['EMAIL_FROM'] ?? EMAIL_SENDER);
      if (!from.success) throw createAppError('ERR_CONFIG_INVALID');
      return createCloudflareEmailProvider(readBinding<SendEmailBinding>(env, 'EMAIL', hasMethods('send')), from.data);
    }
    case 'local':
      return createLocalMailboxProvider(env['DEV_MAILBOX_ORIGIN'], fetcher);
    case 'test':
      return createCapturingEmailProvider();
  }
}

// Auth mail (anyone can cause it) and signer mail (an account causes it)
// spend separate budgets, so strangers signing up cannot use up a paying
// account's signer email. Auth mail is also limited by connection, so one
// source cannot spend the day's budget.
export type EmailBudget =
  | { readonly kind: 'auth'; readonly allowConnection: () => Promise<boolean> }
  | { readonly kind: 'signer'; readonly accountID: string; readonly mode: Mode };

export type BudgetedEmailDeps = {
  readonly provider: EmailProvider;
  // takeSpendSlot in its own committed transaction.
  readonly takeSlot: (slot: { readonly kind: Extract<SpendKind, 'auth_email' | 'signer_email'>; readonly accountID: string | null; readonly mode: Mode }) => Promise<SpendSlot>;
  // sendOperatorAlert, when a global budget reaches its alert point.
  readonly alertOperator: (code: AlertCode) => Promise<unknown>;
};

export type EmailOutcome = 'sent' | 'connection_limited' | 'account_limited' | 'budget_exhausted';

async function takeEmailSlot(deps: BudgetedEmailDeps, budget: EmailBudget): Promise<SpendSlot> {
  // The auth budget is global only and ignores the mode.
  if (budget.kind === 'auth') return deps.takeSlot({ kind: 'auth_email', accountID: null, mode: 'live' });
  return deps.takeSlot({ kind: 'signer_email', accountID: budget.accountID, mode: budget.mode });
}

function refuseEmail(budget: EmailBudget, outcome: Exclude<EmailOutcome, 'sent'>): EmailOutcome {
  logEvent({ level: 'info', metric: METRIC_EMAIL_REFUSED, budget: budget.kind, reason: outcome });
  return outcome;
}

// Sends an email a caller caused, if its budget has room.
export async function sendBudgetedEmail(deps: BudgetedEmailDeps, budget: EmailBudget, email: OutboundEmail): Promise<EmailOutcome> {
  if (budget.kind === 'auth' && !(await budget.allowConnection())) return refuseEmail(budget, 'connection_limited');
  const slot = await takeEmailSlot(deps, budget);
  if (!slot.taken) return refuseEmail(budget, slot.refusedBy === 'account' ? 'account_limited' : 'budget_exhausted');
  if (slot.alertDue) await deps.alertOperator(budget.kind === 'auth' ? ALERT_AUTH_EMAIL_BUDGET : ALERT_SIGNER_EMAIL_BUDGET);
  await deps.provider.send(email);
  return 'sent';
}
