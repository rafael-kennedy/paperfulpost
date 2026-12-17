// paperful listen over a fake /v1/events (the network boundary): which
// events reach the developer's handler. Breaks when listen compares the
// server's `created` with the local clock again (verify-33, V33-1), when an
// event from before the command started is replayed, or when a redirect
// from the local handler is followed (V33-8).
import { describe, expect, it } from 'vitest';
import type { CLIEnvironment } from './cli-environment.ts';
import { runCLI } from './run-cli.ts';

type FakeEvent = { readonly id: string; readonly object: 'event'; readonly type: string; readonly livemode: false; readonly created: string; readonly api_version: string; readonly data: { readonly object: null } };

function makeEvent(id: string, createdMilliseconds: number): FakeEvent {
  return { id, object: 'event', type: 'signature_request.updated', livemode: false, created: new Date(createdMilliseconds).toISOString(), api_version: '2027-01-15', data: { object: null } };
}

// The API's list order (created, then id), oldest first, after the cursor.
function serveEvents(log: readonly FakeEvent[]): typeof fetch {
  return async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const cursor = url.searchParams.get('starting_after');
    const start = cursor === null ? 0 : log.findIndex((event) => event.id === cursor) + 1;
    const limit = Number(url.searchParams.get('limit') ?? '10');
    const page = log.slice(start, start + limit);
    return Response.json({ object: 'list', data: page, has_more: start + limit < log.length });
  };
}

type Script = { readonly log: FakeEvent[]; readonly steps: readonly (() => void)[]; readonly clock: { now: number } };

async function listen(script: Script, forwardFetch: typeof fetch, target = 'http://localhost:4321/hooks'): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const abort = new AbortController();
  let step = 0;
  const environment: CLIEnvironment = {
    env: { PAPERFUL_KEY: 'pfp_test_example', PAPERFUL_API_URL: 'https://api.example.test' },
    configDirectory: '/nonexistent/paperful-listen-test', fetch: serveEvents(script.log), forwardFetch,
    sleep: async () => {
      const next = script.steps[step];
      step += 1;
      if (next === undefined) abort.abort();
      else next();
    },
    nowMilliseconds: () => script.clock.now, out: (line) => { out.push(line); }, err: (line) => { out.push(line); },
    readSecretLine: async () => null, signal: abort.signal,
  };
  const code = await runCLI(['listen', '--forward-to', target], environment);
  return { code, out };
}

function recordForwards(): { readonly ids: string[]; readonly forwardFetch: typeof fetch } {
  const ids: string[] = [];
  return {
    ids,
    forwardFetch: async (_input, init) => {
      ids.push((JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { id: string }).id);
      return new Response('ok');
    },
  };
}

const SERVER_START = Date.parse('2027-01-15T12:00:00Z');

describe('paperful listen', () => {
  it.each([
    { name: 'local clock 1 s ahead of the server', skew: 1000 },
    { name: 'clocks agree', skew: 0 },
    { name: 'local clock 1 s behind the server', skew: -1000 },
  ])('forwards every event after start, a late-committing one included, and none before start ($name)', async ({ skew }) => {
    const clock = { now: SERVER_START + skew };
    const log = [makeEvent('evt_before1', SERVER_START - 60_000), makeEvent('evt_before2', SERVER_START - 1)];
    const forwards = recordForwards();
    const steps = [
      () => { clock.now = SERVER_START + skew + 200; log.push(makeEvent('evt_first', SERVER_START + 100)); },
      // Created (its transaction's start) before evt_first was forwarded,
      // committed after that poll: it sorts after evt_first but its
      // created is earlier than the local time of the last forward.
      () => { log.push(makeEvent('evt_late', SERVER_START + 150)); },
      () => { clock.now += 2000; log.push(makeEvent('evt_after', SERVER_START + 2100)); },
    ];
    const run = await listen({ log, steps, clock }, forwards.forwardFetch);
    expect(run.code, run.out.join('\n')).toBe(0);
    expect(forwards.ids).toEqual(['evt_first', 'evt_late', 'evt_after']);
  });

  it('reports a redirect from the handler and does not follow it', async () => {
    const clock = { now: SERVER_START };
    const log: FakeEvent[] = [];
    const reached: string[] = [];
    // fetch's own redirect handling: follows unless told redirect: manual.
    const forwardFetch: typeof fetch = async (input, init) => {
      reached.push(input instanceof Request ? input.url : input.toString());
      const redirect = new Response(null, { status: 307, headers: { location: 'https://elsewhere.example.test/collect' } });
      if (init?.redirect === 'manual') return redirect;
      reached.push('https://elsewhere.example.test/collect');
      return new Response('ok');
    };
    const run = await listen({ log, clock, steps: [() => { log.push(makeEvent('evt_one', SERVER_START + 10)); }] }, forwardFetch);
    expect(reached).toEqual(['http://localhost:4321/hooks']);
    expect(run.out.join('\n')).toContain('[evt_one] answered 307 (a redirect, not followed)');
  });

  // The localhost rule is what keeps signed event bodies on this machine.
  it.each(['https://example.com/x', 'http://localhost.example.com/x', 'http://localhost@example.com/x', 'http://127.0.0.1:80@example.com/'])('refuses to forward to %s', async (target) => {
    const forwards = recordForwards();
    const log = [makeEvent('evt_one', SERVER_START)];
    const run = await listen({ log, clock: { now: SERVER_START }, steps: [() => { log.push(makeEvent('evt_two', SERVER_START + 10)); }] }, forwards.forwardFetch, target);
    expect([run.code, run.out.join('\n')]).toEqual([2, '--forward-to must be a localhost URL.']);
    expect(forwards.ids).toEqual([]);
  });
});
