// Wording for an API error code, in one place for every screen.
import { readCopy, type CopyKey } from '@/copy/copy-shared';
import { Notice } from '@/ui/notice';

const ERROR_COPY: Readonly<Record<string, CopyKey>> = {
  live_mode_unavailable: 'COPY_DASH_ERROR_LIVE_MODE_UNAVAILABLE',
  live_not_ready: 'COPY_DASH_ERROR_LIVE_NOT_READY',
  account_frozen: 'COPY_DASH_ERROR_ACCOUNT_FROZEN',
  step_up_required: 'COPY_DASH_ERROR_STEP_UP_REQUIRED',
  rate_limited: 'COPY_DASH_ERROR_RATE_LIMITED',
  parameter_invalid: 'COPY_DASH_ERROR_PARAMETER_INVALID',
  parameter_missing: 'COPY_DASH_ERROR_PARAMETER_INVALID',
  resource_missing: 'COPY_DASH_ERROR_NOT_FOUND',
  ERR_SIGN_IN_FAILED: 'COPY_DASH_ERROR_STEP_UP_WRONG',
  ERR_SECOND_FACTOR_INVALID: 'COPY_DASH_ERROR_STEP_UP_WRONG',
  ERR_RATE_LIMITED: 'COPY_DASH_ERROR_RATE_LIMITED',
  ERR_STEP_UP_REQUIRED: 'COPY_DASH_ERROR_STEP_UP_REQUIRED',
  ERR_MFA_STATE_INVALID: 'COPY_DASH_ERROR_MFA_STATE',
  setting_invalid: 'COPY_DASH_ERROR_PARAMETER_INVALID',
  embed_origin_limit_reached: 'COPY_DASH_ERROR_EMBED_LIMIT',
  insufficient_balance: 'COPY_DASH_ERROR_INSUFFICIENT_BALANCE',
  service_misconfigured: 'COPY_DASH_ERROR_PAYMENTS_UNAVAILABLE',
  export_too_large: 'COPY_DASH_ERROR_EXPORT_TOO_LARGE',
  export_failed: 'COPY_DASH_ERROR_EXPORT_FAILED',
};

export function ErrorNotice({ code }: { code: string | null }) {
  if (code === null) return null;
  return <Notice tone="danger" title={readCopy(ERROR_COPY[code] ?? 'COPY_DASH_ERROR_OTHER', { code })} />;
}
