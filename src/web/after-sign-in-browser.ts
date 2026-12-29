// Where a browser goes once signed in: the dashboard, or the key approval
// link it opened while signed out. localStorage, because sign up finishes
// in the tab the emailed link opens. Only a value of the link's own shape is
// read back, and only as that page's fragment, so this cannot send anyone
// elsewhere.
import { buildKeyApprovalPath, KEY_APPROVAL_MINUTES, KEY_APPROVAL_PATH, KEY_APPROVAL_SHAPE } from '@/accounts/accounts-shared';
import { AFTER_SIGN_IN_PATH } from '@/auth/auth-shared';

const STORAGE_KEY = 'pfp_key_approval';

export function readKeyApproval(hash: string): string | null {
  const approval = new URLSearchParams(hash.slice(1)).get('approval');
  return approval !== null && KEY_APPROVAL_SHAPE.test(approval) ? approval : null;
}

// Called as a signed-out browser leaves for the sign in page.
export function rememberKeyApproval(): void {
  if (window.location.pathname !== KEY_APPROVAL_PATH) return;
  const approval = readKeyApproval(window.location.hash);
  if (approval !== null) window.localStorage.setItem(STORAGE_KEY, `${String(Date.now() + KEY_APPROVAL_MINUTES * 60_000)} ${approval}`);
}

export function forgetKeyApproval(): void {
  window.localStorage.removeItem(STORAGE_KEY);
}

export function readAfterSignInPath(): string {
  const [until = '', approval = ''] = (window.localStorage.getItem(STORAGE_KEY) ?? '').split(' ');
  return Number(until) > Date.now() && KEY_APPROVAL_SHAPE.test(approval) ? buildKeyApprovalPath(approval) : AFTER_SIGN_IN_PATH;
}
