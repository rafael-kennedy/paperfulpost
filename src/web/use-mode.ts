// Test or live, kept in the address as ?mode=live so a reload, a link and
// the return from Checkout all stay in the same mode. Test is the default.
import { useSearchParams } from 'react-router';
import type { Mode } from '@/accounts/accounts-shared';

export function useMode(): Mode {
  const [params] = useSearchParams();
  return params.get('mode') === 'live' ? 'live' : 'test';
}

// A dashboard path that keeps the mode.
export function buildModeHref(path: string, mode: Mode): string {
  return mode === 'live' ? `${path}?mode=live` : path;
}
