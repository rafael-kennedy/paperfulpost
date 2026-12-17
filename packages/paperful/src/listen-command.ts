// paperful listen --forward-to URL: polls /v1/events and replays each new
// event to a local handler, signed with a local secret printed at start,
// as Stripe's CLI does. The developer puts that secret in their handler;
// it is not the endpoint's real secret. At start the cursor moves to the
// newest event once, so events from before the command started are not
// replayed; after that every event the cursor yields is forwarded, in the
// API's order, with no clock comparison (verify-33, V33-1): the server's
// `created` and the local clock are never compared, so clock skew and an
// event that commits late cannot drop an event.
import { parseArgs } from 'node:util';
import { PaperfulError } from './paperful-error.ts';
import type { Paperful, PaperfulEvent } from './paperful-client.ts';
import { createWebhookHeaders } from './verify-webhook.ts';
import { CONNECTION_OPTIONS, isFailure, resolveClient } from './cli-client.ts';
import type { CLIEnvironment, CLIFailure } from './cli-environment.ts';
import { decidePoll } from './poll-schedule.ts';

// Standard Webhooks secrets are whsec_ plus base64. "local" is valid
// base64, so the secret reads as local and every Standard Webhooks
// library decodes it.
export function createLocalSecret(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const random = Array.from(crypto.getRandomValues(new Uint8Array(31)), (byte) => alphabet[byte % alphabet.length]).join('');
  return `whsec_local${random}`;
}

type Forwarding = { readonly environment: CLIEnvironment; readonly target: string; readonly secret: string };

async function forwardEvent(forwarding: Forwarding, event: PaperfulEvent): Promise<void> {
  const { environment, target, secret } = forwarding;
  const body = JSON.stringify(event);
  const headers = await createWebhookHeaders(secret, { id: event.id, timestamp: Math.floor(environment.nowMilliseconds() / 1000), body });
  try {
    // A redirect is reported, not followed: following it would send the
    // signed body past the localhost rule (verify-33, V33-8).
    const response = await environment.forwardFetch(target, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body, redirect: 'manual' });
    const redirected = response.status >= 300 && response.status < 400 ? ' (a redirect, not followed)' : '';
    environment.out(`  --> ${event.type} [${event.id}] answered ${String(response.status)}${redirected}`);
  } catch {
    environment.out(`  --> ${event.type} [${event.id}] not delivered: nothing is answering at ${target}`);
  }
}

type ListenState = { cursor: string | undefined; skippedToNewest: boolean; lastEventAt: number };

function listAfter(client: Paperful, cursor: string | undefined): AsyncIterable<PaperfulEvent> {
  return client.events.list(cursor === undefined ? { limit: 100 } : { limit: 100, starting_after: cursor });
}

// The first pass only moves the cursor to the newest event. Every later
// pass forwards each event after the cursor. lastEventAt paces polling
// only (poll-schedule.ts).
async function pollOnce(client: Paperful, forwarding: Forwarding, state: ListenState): Promise<void> {
  for await (const event of listAfter(client, state.cursor)) {
    if (state.skippedToNewest) {
      state.lastEventAt = forwarding.environment.nowMilliseconds();
      await forwardEvent(forwarding, event);
    }
    state.cursor = event.id;
  }
  state.skippedToNewest = true;
}

function describePollFailure(error: unknown): CLIFailure | string {
  if (!(error instanceof PaperfulError)) return '  (poll failed, trying again: no response)';
  if (error.status === 401) return { kind: 'api', message: 'The API refused the key. Run `paperful login` again.' };
  return `  (poll failed, trying again: ${error.code})`;
}

export async function runListen(args: readonly string[], environment: CLIEnvironment): Promise<CLIFailure | null> {
  const { values } = parseArgs({ args: [...args], options: { ...CONNECTION_OPTIONS, 'forward-to': { type: 'string' } } });
  const target = values['forward-to'];
  if (target === undefined) return { kind: 'usage', message: 'listen needs --forward-to, for example --forward-to http://localhost:3000/webhooks/paperful.' };
  if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/u.test(target)) return { kind: 'usage', message: '--forward-to must be a localhost URL.' };
  const connection = await resolveClient(environment, values);
  if (isFailure(connection)) return connection;

  const forwarding: Forwarding = { environment, target, secret: createLocalSecret() };
  environment.out(`Local signing secret (put it in your handler): ${forwarding.secret}`);
  const state: ListenState = { cursor: undefined, skippedToNewest: false, lastEventAt: environment.nowMilliseconds() };
  while (!environment.signal.aborted) {
    try {
      const wasReady = state.skippedToNewest;
      await pollOnce(connection.client, forwarding, state);
      // Every event after this line is forwarded.
      if (!wasReady) environment.out(`Ready. Forwarding events to ${target}`);
    } catch (error) {
      const problem = describePollFailure(error);
      if (typeof problem !== 'string') return problem;
      environment.out(problem);
    }
    const decision = decidePoll(environment.nowMilliseconds() - state.lastEventAt);
    if (decision.stop) {
      environment.out('No events for 8 hours; stopping. Run `paperful listen` again to resume.');
      return null;
    }
    await environment.sleep(decision.waitMilliseconds, environment.signal);
  }
  return null;
}
