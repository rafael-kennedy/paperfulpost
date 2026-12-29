// Cloudflare Turnstile, invisible mode, checked by siteverify from the auth
// Worker. Locally and in tests a fake takes the place of the network call.
import { z } from 'zod';
import { LOCAL_BOT_PASS_TOKEN } from '@/bot-check/bot-check-shared';

export type BotCheck = {
  // True when the token proves a passed challenge.
  readonly verify: (token: string | null, remoteIP: string | null) => Promise<boolean>;
};

// Local and test only: the Worker selects it only when APP_ENV is not
// production.
export const fakeBotCheck: BotCheck = {
  verify: async (token) => token === LOCAL_BOT_PASS_TOKEN,
};

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const siteverifySchema = z.object({ success: z.boolean() });

export function createTurnstileBotCheck(secretKey: string, fetcher: (request: Request) => Promise<Response>): BotCheck {
  return {
    verify: async (token, remoteIP) => {
      if (token === null || token.length === 0) return false;
      const body = new FormData();
      body.set('secret', secretKey);
      body.set('response', token);
      if (remoteIP !== null) body.set('remoteip', remoteIP);
      try {
        const response = await fetcher(new Request(SITEVERIFY_URL, { method: 'POST', body }));
        const parsed = siteverifySchema.safeParse(await response.json());
        return parsed.success && parsed.data.success;
      } catch {
        // Turnstile unreachable: the check fails closed.
        return false;
      }
    },
  };
}
