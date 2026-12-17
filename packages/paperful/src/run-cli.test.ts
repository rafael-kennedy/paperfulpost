// The CLI's exit codes, key handling and polling over a fake API (the
// network boundary). Breaks when no answer from the API exits with the
// usage code, when a key typed as an argument is echoed, when the key is
// sent over plain http to another machine, or when `logs tail --follow`
// polls forever (verify-33, V33-10).
import { describe, expect, it } from 'vitest';
import type { CLIEnvironment } from './cli-environment.ts';
import { runCLI } from './run-cli.ts';

const KEY = 'pfp_test_exampleexample01';

type Run = { readonly code: number; readonly out: string[]; readonly err: string[]; readonly fetched: string[]; readonly waits: number[] };

type Setup = { readonly answer?: (url: URL) => Response; readonly env?: Readonly<Record<string, string>>; readonly maxSleeps?: number };

async function run(argv: string[], setup: Setup = {}): Promise<Run> {
  const result: Run = { code: -1, out: [], err: [], fetched: [], waits: [] };
  const abort = new AbortController();
  const clock = { now: Date.parse('2027-01-15T12:00:00Z') };
  const environment: CLIEnvironment = {
    env: setup.env ?? { PAPERFUL_KEY: KEY, PAPERFUL_API_URL: 'https://api.example.test' },
    configDirectory: '/nonexistent/paperful-cli-test',
    fetch: async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      result.fetched.push(url.toString());
      if (setup.answer === undefined) throw new TypeError('fetch failed');
      return setup.answer(url);
    },
    forwardFetch: async () => new Response('ok'),
    sleep: async (milliseconds) => {
      result.waits.push(milliseconds);
      clock.now += milliseconds;
      // A loop that never ends fails the test instead of hanging it.
      if (result.waits.length >= (setup.maxSleeps ?? 5000)) abort.abort();
    },
    nowMilliseconds: () => clock.now,
    out: (line) => { result.out.push(line); }, err: (line) => { result.err.push(line); },
    readSecretLine: async () => null, signal: abort.signal,
  };
  return { ...result, code: await runCLI(argv, environment) };
}

describe('paperful CLI', () => {
  it('exits 1, not the usage code, when the API does not answer', async () => {
    for (const argv of [['logs', 'tail'], ['events', 'resend', 'evt_abc'], ['trigger', 'signature_request.created'], ['login', '--key', KEY]]) {
      const result = await run(argv);
      expect(result.fetched.length, argv.join(' ')).toBeGreaterThan(0);
      expect([argv.join(' '), result.code]).toEqual([argv.join(' '), 1]);
    }
  });

  it('never prints a key given as an argument', async () => {
    for (const argv of [['login', KEY], ['listen', KEY, '--forward-to', 'http://localhost:4321/'], ['logs', 'tail', KEY]]) {
      const result = await run(argv, { answer: () => Response.json({}) });
      expect([argv[0], result.code]).toEqual([argv[0], 2]);
      expect(result.err.length).toBeGreaterThan(0);
      expect([...result.out, ...result.err].join('\n')).not.toContain('exampleexample01');
      expect(result.fetched).toEqual([]);
    }
  });

  it('sends the key over https, or http to localhost only', async () => {
    const balance = (): Response => Response.json({ object: 'balance' });
    const refused = [
      await run(['login', '--key', KEY, '--api-url', 'http://api.example.test'], { answer: balance }),
      await run(['logs', 'tail', '--api-url', 'http://api.example.test'], { answer: balance }),
      await run(['logs', 'tail'], { answer: balance, env: { PAPERFUL_KEY: KEY, PAPERFUL_API_URL: 'http://localhost.example.test:8787' } }),
    ];
    for (const result of refused) expect([result.code, result.fetched]).toEqual([2, []]);
    const local = await run(['logs', 'tail', '--api-url', 'http://localhost:8787'], { answer: () => Response.json({ object: 'list', data: [], has_more: false }) });
    expect([local.code, local.fetched]).toEqual([0, ['http://localhost:8787/v1/request_logs?limit=20']]);
  });

  it('logs tail --follow backs off when idle and stops after 8 hours', async () => {
    let polls = 0;
    // Each poll is itself logged, so every page has one new entry: the
    // previous poll. That is not activity.
    const answer = (): Response => {
      polls += 1;
      const ownPoll = { id: `rlog_${String(polls)}`, object: 'request_log', method: 'GET', path: '/v1/request_logs', status: 200, request_id: `req_${String(polls)}`, created: '2027-01-15T12:00:00Z' };
      return Response.json({ object: 'list', data: [ownPoll], has_more: false });
    };
    const result = await run(['logs', 'tail', '--follow'], { answer });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(result.waits.slice(0, 3)).toEqual([2000, 2000, 2000]);
    expect(result.waits.at(-1)).toBe(30_000);
    expect(result.waits.filter((wait) => wait === 2000)).toHaveLength(150);
    expect(result.out.at(-1)).toContain('No API calls for 8 hours; stopping.');
  });
});
