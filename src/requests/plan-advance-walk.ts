// The steps POST /v1/test_helpers/signature_requests/{id}/advance takes to
// reach its target (plan 0002, unit 4, R1-19): the ones the real path
// cannot skip, so a test request fires the same events, in the same order,
// as a live one. Mail goes out (in_mail, delivered) before anything comes
// back; a return is received before it is checked, completed or found
// wanting. Optional stops (return_in_mail, checking, attesting) appear only
// when they are the target. A test request whose signer postal code is
// 00001 (the magic address) comes back undeliverable once it is in the
// mail.
import { readStatusDetails, type RequestOutcome, type RequestStatus } from '@/requests/requests-shared';

export type WalkPosition = { readonly status: RequestStatus; readonly statusDetail: string | null };
export type WalkStep = WalkPosition & { readonly outcome: RequestOutcome | null };
export type WalkTarget = { readonly status: RequestStatus; readonly statusDetail: string | null; readonly outcome: RequestOutcome | null };
export type WalkFacts = { readonly mailed: boolean; readonly undeliverable: boolean };

// The forward path of an open request, in order.
const PATH: readonly WalkPosition[] = [
  { status: 'awaiting_signer', statusDetail: 'printing' },
  { status: 'awaiting_signer', statusDetail: 'in_mail' },
  { status: 'awaiting_signer', statusDetail: 'delivered' },
  { status: 'awaiting_signer', statusDetail: 'return_in_mail' },
  { status: 'processing', statusDetail: 'received' },
  { status: 'processing', statusDetail: 'checking' },
  { status: 'processing', statusDetail: 'attesting' },
];
const RECEIVED = 4;
const DELIVERED = 2;
// requires_action waits on the caller just before a return is received
// again (a missing page arrives, a fixed document is mailed back).
const REQUIRES_ACTION = RECEIVED - 0.5;
const PROCESSING_PROBLEMS: readonly string[] = ['content_mismatch', 'missing_page', 'blank_field', 'unreadable'];

function pathIndex(position: WalkPosition): number {
  if (position.status === 'requires_action') return REQUIRES_ACTION;
  return PATH.findIndex((step) => step.status === position.status && step.statusDetail === position.statusDetail);
}

function isRequired(index: number, facts: WalkFacts): boolean {
  if (index === RECEIVED) return true;
  return facts.mailed && (index === 1 || index === DELIVERED);
}

// Path positions strictly after from and up to (excluding) end that the
// real path cannot skip.
function requiredBetween(from: number, end: number, facts: WalkFacts): WalkStep[] {
  const steps: WalkStep[] = [];
  for (let index = Math.floor(from) + 1; index < end; index += 1) {
    const position = PATH[index];
    if (position !== undefined && isRequired(index, facts)) steps.push({ ...position, outcome: null });
  }
  return steps;
}

// Where the target sits on the path, and the last path step it needs
// before it.
function targetIndex(target: WalkTarget): { readonly index: number; readonly after: number } | null {
  if (target.status === 'awaiting_signer' || target.status === 'processing') {
    const index = pathIndex(target);
    return index < 0 ? null : { index, after: index };
  }
  if (target.status === 'completed') return { index: PATH.length, after: RECEIVED + 1 };
  if (target.status === 'requires_action') {
    if (target.statusDetail === 'undeliverable') return { index: DELIVERED, after: DELIVERED };
    return PROCESSING_PROBLEMS.includes(target.statusDetail ?? '') ? { index: PATH.length, after: RECEIVED + 1 } : null;
  }
  // canceled and expired end the request wherever it is.
  return { index: PATH.length, after: 0 };
}

function isValidTarget(target: WalkTarget): boolean {
  const details = readStatusDetails(target.status);
  const detailOK = details.length === 0 ? target.statusDetail === null : details.includes(target.statusDetail ?? '');
  return detailOK && (target.status === 'completed') === (target.outcome !== null);
}

// The magic undeliverable address: the walk stops in the mail.
function stopUndeliverable(steps: readonly WalkStep[], facts: WalkFacts): WalkStep[] {
  if (!facts.undeliverable || !facts.mailed) return [...steps];
  const cut = steps.findIndex((step) => step.status !== 'awaiting_signer' || pathIndex(step) >= DELIVERED);
  if (cut < 0) return [...steps];
  return [...steps.slice(0, cut), { status: 'requires_action', statusDetail: 'undeliverable', outcome: null }];
}

// The steps from current to target, or null when the target is not ahead
// of the request (the caller gets transition_invalid).
// Whether the target lies ahead of the request at path index from.
function isAhead(target: WalkTarget, placed: { readonly index: number }, from: number): boolean {
  const onPath = target.status === 'awaiting_signer' || target.status === 'processing';
  if (onPath) return placed.index > from;
  if (target.status === 'requires_action' && target.statusDetail === 'undeliverable') return from < DELIVERED;
  return true;
}

export function planAdvanceWalk(current: WalkPosition, target: WalkTarget, facts: WalkFacts): WalkStep[] | null {
  if (!isValidTarget(target)) return null;
  const from = pathIndex(current);
  const placed = targetIndex(target);
  if (from < 0 || placed === null || !isAhead(target, placed, from)) return null;
  const last: WalkStep = { status: target.status, statusDetail: target.statusDetail, outcome: target.outcome };
  // canceled and expired end the request where it is: no lead-in, and the
  // magic address has nothing to stop.
  if (target.status === 'canceled' || target.status === 'expired') return [last];
  return stopUndeliverable([...requiredBetween(from, placed.after, facts), last], facts);
}
