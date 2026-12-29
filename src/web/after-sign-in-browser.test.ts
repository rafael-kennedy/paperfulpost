// The way back to a key approval link after signing in. Breaks when a
// stored value could send a freshly signed-in browser anywhere but that page
// or the dashboard, or when an old link is returned to.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAfterSignInPath, rememberKeyApproval } from '@/web/after-sign-in-browser';

const APPROVAL = `eyJwIjoxfQ.${'a'.repeat(43)}`;
let stored = new Map<string, string>();

function visit(pathname: string, hash: string): void {
  const localStorage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) };
  vi.stubGlobal('window', { location: { pathname, hash }, localStorage });
  rememberKeyApproval();
}

beforeEach(() => {
  stored = new Map();
  vi.useFakeTimers({ now: new Date('2027-01-15T12:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('after sign in', () => {
  it('returns to an approval link for 30 minutes, then to the dashboard', () => {
    visit('/keys/approve', `#approval=${APPROVAL}`);
    expect(readAfterSignInPath()).toBe(`/keys/approve#approval=${APPROVAL}`);
    vi.advanceTimersByTime(30 * 60_000);
    expect(readAfterSignInPath()).toBe('/');
  });

  it('ignores other pages and anything not shaped like a link', () => {
    visit('/keys', `#approval=${APPROVAL}`);
    expect(readAfterSignInPath()).toBe('/');
    for (const value of ['https://evil.example.com', '//evil.example.com', `${APPROVAL}/x`, 'javascript:alert(1)']) {
      visit('/keys/approve', `#approval=${encodeURIComponent(value)}`);
      expect(readAfterSignInPath()).toBe('/');
      stored.set('pfp_key_approval', `${String(Date.now() + 1000)} ${value}`);
      expect(readAfterSignInPath()).toBe('/');
    }
  });
});
