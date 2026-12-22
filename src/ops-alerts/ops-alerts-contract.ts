// The one sender of alerts to the operator. An alert holds a code, the
// time, and IDs or counts, never personal data, and one code sends at most
// one email an hour, so a failure that repeats cannot flood the inbox. It
// takes no caller's email budget, so exhausted budgets cannot silence it.
import { z } from 'zod';
import { HOUR, systemClock, type Clock } from '@/clock/clock-contract';
import { readEmailProvider, renderEmail, type EmailProvider } from '@/email/email-contract';
import { hasMethods, readBinding, type WorkerEnv } from '@/env/env-contract';
import { createAppError } from '@/errors/app-error';
import { createKVMarkerStore, type MarkerStore } from '@/events/events-contract';
import { logDebugCause, logEvent, METRIC_OPERATOR_ALERT } from '@/logging/logging-contract';
import type { AlertCode } from '@/ops-alerts/ops-alerts-shared';

export type OperatorAlertDeps = {
  readonly provider: EmailProvider;
  // The OPS_ALERTS KV namespace: when each code was last sent.
  readonly store: MarkerStore;
  readonly to: string;
  readonly clock: Clock;
};

// Named IDs and counts for the body.
export type AlertIDs = Readonly<Record<string, string | number>>;

// What passes as an ID: no spaces and no @, so a name or an address given
// by mistake is withheld rather than sent.
const idSchema = z.union([z.number(), z.string().regex(/^[\w.:-]{1,80}$/u)]);

function listIDs(ids: AlertIDs): string {
  return Object.entries(ids).map(([name, value]) => `${name}=${idSchema.safeParse(value).success ? String(value) : '[withheld]'}`).join('; ');
}

// True when this call sent the email. It never throws: an alert is a side
// effect of work that has already happened.
export async function sendOperatorAlert(deps: OperatorAlertDeps, code: AlertCode, ids: AlertIDs = {}): Promise<boolean> {
  try {
    const now = deps.clock.now();
    const key = `alert:${code}`;
    const last = await deps.store.get(key);
    if (last !== null && now.getTime() - new Date(last).getTime() < HOUR) {
      logEvent({ level: 'info', metric: METRIC_OPERATOR_ALERT, code, outcome: 'repeat' });
      return false;
    }
    // Marked before sending: a failed send loses one hour of this code,
    // where marking after could send without end if the write failed.
    await deps.store.put(key, now.toISOString());
    const rendered = renderEmail({ template: 'EMAIL_OPERATOR_ALERT', code, time: now.toISOString(), ids: listIDs(ids) });
    await deps.provider.send({ to: deps.to, ...rendered });
    logEvent({ level: 'info', metric: METRIC_OPERATOR_ALERT, code, outcome: 'sent' });
    return true;
  } catch {
    logEvent({ level: 'info', metric: METRIC_OPERATOR_ALERT, code, outcome: 'failed' });
    return false;
  }
}

// A Worker's alert sender from its env: the OPS_ALERTS namespace, the
// OPERATOR_ALERT_EMAIL secret and the Worker's email provider.
export function readOperatorAlertDeps(env: WorkerEnv, options: { readonly fetcher: (request: Request) => Promise<Response>; readonly clock: Clock }): OperatorAlertDeps {
  const to = z.email().safeParse(env['OPERATOR_ALERT_EMAIL']);
  if (!to.success) throw createAppError('ERR_CONFIG_INVALID');
  return {
    provider: readEmailProvider(env, options.fetcher),
    store: createKVMarkerStore(readBinding(env, 'OPS_ALERTS', hasMethods('get', 'put'))),
    to: to.data,
    clock: options.clock,
  };
}

// A deployed Worker's alert sender. The settings are read when an alert is
// sent, so a Worker without them still does its work; a missing one is
// logged.
export function createWorkerAlertSender(env: WorkerEnv): (code: AlertCode, ids: AlertIDs) => Promise<boolean> {
  return async (code, ids) => {
    try {
      return await sendOperatorAlert(readOperatorAlertDeps(env, { fetcher: async (request) => fetch(request), clock: systemClock }), code, ids);
    } catch (error) {
      logEvent({ level: 'error', code: 'ERR_CONFIG_INVALID', path: 'operator_alert' });
      logDebugCause(error);
      return false;
    }
  };
}
