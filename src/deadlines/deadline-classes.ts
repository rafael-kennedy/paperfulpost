// The deadline classes a pass runs, in order. Each processes at most the
// pass bound of due items and names its marker granularity; after each,
// the pass puts the class's next marker from the earliest due time left
// (deadline_next_due in deadlines-functions.sql, one branch per class), so
// the chain renews itself and a row needs no marker from its writer once
// any pass has run after it.
import type { DeadlineGranularity } from '@/deadlines/read-deadline-marker-key';
import type { DeadlinePassDeps } from '@/deadlines/deadline-pass-deps';
import { expireDueRequests } from '@/deadlines/expire-due-requests';

export const DEADLINE_CLASS_NAMES = ['request_expiry'] as const;
export type DeadlineClassName = (typeof DEADLINE_CLASS_NAMES)[number];

export type DeadlineClassRun = { readonly processed: number; readonly failed: number };

type DeadlineClass = {
  readonly granularity: DeadlineGranularity;
  readonly runDue: (deps: DeadlinePassDeps, limit: number) => Promise<DeadlineClassRun>;
};

export const DEADLINE_CLASSES: Readonly<Record<DeadlineClassName, DeadlineClass>> = {
  request_expiry: { granularity: 'hour', runDue: expireDueRequests },
};
