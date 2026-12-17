// The static IP relay's address checks (R1-7): it can reach private
// networks, so it refuses any host with a private answer, and connects to
// the address it checked, never resolving again, so a DNS rebind between
// check and connect has nothing to swap.
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@/errors/app-error';
import { relayFetch, type RelayConnector, type RelayResolver } from '@/relay/relay-guard';

const URL_A = 'https://hooks.caller-fixture.net/in';
const PUBLIC = '93.184.216.34';

function recordingConnector(respond: (target: Parameters<RelayConnector>[0]) => Response = () => new Response('ok')) {
  const targets: { address: string; hostname: string; url: string }[] = [];
  const connect: RelayConnector = async (target) => {
    targets.push({ address: target.address, hostname: target.hostname, url: target.request.url });
    return respond(target);
  };
  return { targets, connect };
}

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'none';
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
}

const post = { method: 'POST', headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode('{}') } as const;

describe('relay guard', () => {
  it.each([
    ['10.0.0.1'], ['::ffff:10.0.0.1'], ['169.254.169.254'], ['127.0.0.1'], ['100.64.0.1'], ['::1'], ['fd00::1'], ['fe80::1'],
    ['64:ff9b::a00:1'], ['2002:a00:1::'], ['0.0.0.0'], ['224.0.0.1'],
    // V3-9: IPv4-translated, local-use NAT64 and the other IANA special-purpose IPv6 ranges.
    ['::ffff:0:10.0.0.1'], ['::ffff:0:a00:1'], ['64:ff9b:1::a00:1'], ['64:ff9b:1:ffff::808:808'], ['2001:2::1'], ['2001:20::1'],
    ['100::1'], ['100:0:0:1::1'], ['3fff::1'], ['5f00::1'], ['fec0::1'], ['::'],
  ])('refuses a host resolving to %s', async (address) => {
    const { targets, connect } = recordingConnector();
    const code = await codeOf(relayFetch(URL_A, post, { ownHosts: [], resolve: async () => [address], connect }));
    expect([code, targets]).toEqual(['ERR_URL_REFUSED', []]);
  });

  // The positive control: public answers, also when carried in a v6 form.
  it.each([[PUBLIC], ['2606:4700::1111'], ['::ffff:93.184.216.34'], ['64:ff9b::5db8:d822']])('connects to a host resolving to %s', async (address) => {
    const { targets, connect } = recordingConnector();
    const response = await relayFetch(URL_A, post, { ownHosts: [], resolve: async () => [address], connect });
    expect([response.status, targets.map((target) => target.address)]).toEqual([200, [address]]);
  });

  it('refuses a host when any one of its answers is private', async () => {
    const { targets, connect } = recordingConnector();
    const code = await codeOf(relayFetch(URL_A, post, { ownHosts: [], resolve: async () => [PUBLIC, '10.0.0.1'], connect }));
    expect([code, targets]).toEqual(['ERR_URL_REFUSED', []]);
  });

  it('connects to the address it checked when DNS answers public, then private', async () => {
    const answers = [[PUBLIC], ['10.0.0.1']];
    let lookups = 0;
    const resolve: RelayResolver = async () => answers[lookups++] ?? [];
    const { targets, connect } = recordingConnector();
    const response = await relayFetch(URL_A, post, { ownHosts: [], resolve, connect });
    expect(response.status).toBe(200);
    expect(targets).toEqual([{ address: PUBLIC, hostname: 'hooks.caller-fixture.net', url: URL_A }]);
    expect(lookups).toBe(1);
  });

  it('resolves and checks each redirect hop again', async () => {
    const resolve: RelayResolver = async (hostname) => (hostname === 'hooks.caller-fixture.net' ? [PUBLIC] : ['10.1.2.3']);
    const { targets, connect } = recordingConnector(() => new Response(null, { status: 307, headers: { location: 'https://internal-looking.caller-fixture.net/x' } }));
    const code = await codeOf(relayFetch(URL_A, post, { ownHosts: [], resolve, connect }));
    expect([code, targets.map((target) => target.address)]).toEqual(['ERR_URL_REFUSED', [PUBLIC]]);
  });

  it('applies the URL rules before resolving', async () => {
    let lookups = 0;
    const { connect } = recordingConnector();
    const code = await codeOf(relayFetch('https://10.0.0.1/in', post, { ownHosts: [], resolve: async () => { lookups += 1; return [PUBLIC]; }, connect }));
    expect([code, lookups]).toEqual(['ERR_URL_REFUSED', 0]);
  });

  // V17-3: one deadline for the whole exchange, across hops, not an idle
  // timeout per connection.
  it('ends the whole exchange at the deadline, across redirect hops', async () => {
    const hops: string[] = [];
    const connect: RelayConnector = async ({ request, signal }) => {
      hops.push(request.url);
      if (hops.length === 1) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        return new Response(null, { status: 307, headers: { location: 'https://hooks.caller-fixture.net/next' } });
      }
      // The second hop answers only when the deadline aborts it.
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new TypeError('aborted'));
        });
      });
    };
    // On the test's clock, not the wall's, so a loaded runner cannot move
    // it: the exchange has ended 300 ms in, where a per-hop timeout would
    // end at 150 + 200 ms or later.
    vi.useFakeTimers();
    try {
      let settled = false;
      const outcome = codeOf(relayFetch(URL_A, post, { ownHosts: [], resolve: async () => [PUBLIC], connect, deadlineMs: 200 })).finally(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(300);
      expect(settled).toBe(true);
      expect([await outcome, hops]).toEqual(['ERR_URL_FETCH_FAILED', [URL_A, 'https://hooks.caller-fixture.net/next']]);
    } finally {
      vi.useRealTimers();
    }
  });
});
