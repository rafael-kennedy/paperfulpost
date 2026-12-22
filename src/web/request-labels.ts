// The words for a request's status, shared by the list and the detail.
import type { CopyKey } from '@/copy/copy-shared';
import type { RequestStatus } from '@/requests/requests-shared';

export const REQUEST_STATUS_COPY: Record<RequestStatus, CopyKey> = {
  awaiting_signer: 'COPY_DASH_STATUS_AWAITING_SIGNER',
  processing: 'COPY_DASH_STATUS_PROCESSING',
  requires_action: 'COPY_DASH_STATUS_REQUIRES_ACTION',
  completed: 'COPY_DASH_STATUS_COMPLETED',
  canceled: 'COPY_DASH_STATUS_CANCELED',
  expired: 'COPY_DASH_STATUS_EXPIRED',
};
