// Loads Cloudflare Turnstile on the auth pages and renders it into a box,
// reporting each fresh token. With no site key (local only) it reports the
// local pass token at once and loads nothing.
import { LOCAL_BOT_PASS_TOKEN } from '@/bot-check/bot-check-shared';

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type Turnstile = { render: (box: HTMLElement, options: { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void }) => string };

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    script.addEventListener('load', () => {
      const turnstile = window.turnstile;
      if (turnstile === undefined) reject(new Error('Turnstile did not load'));
      else resolve(turnstile);
    });
    script.addEventListener('error', () => reject(new Error('Turnstile did not load')));
    document.head.appendChild(script);
  });
  return loading;
}

// Renders the check; onToken gets null when a token expires or the script
// fails, so the form stays disabled until a fresh one arrives.
export async function renderBotCheck(box: HTMLElement, siteKey: string | null, onToken: (token: string | null) => void): Promise<void> {
  if (siteKey === null) {
    onToken(LOCAL_BOT_PASS_TOKEN);
    return;
  }
  try {
    const turnstile = await loadTurnstile();
    turnstile.render(box, { sitekey: siteKey, callback: onToken, 'expired-callback': () => onToken(null) });
  } catch {
    onToken(null);
  }
}
