// The original paper's states as the API shows them, and the bodies of
// the custodian's console calls and the caller's routes.
import { z } from 'zod';
import { STAFF_API_PATH } from '@/staff/staff-shared';

// pending: not filed or shredded yet. held: in a sleeve. destroyed:
// shredded before a witness. released: mailed to the address the account
// gave.
export const ORIGINAL_STATES = ['pending', 'held', 'destroyed', 'released'] as const;

// A release waits for the account user's confirmation, then for a
// custodian to mail it.
export const RELEASE_STATES = ['pending', 'confirmed', 'mailed'] as const;

export const ORIGINALS_API_PATH = `${STAFF_API_PATH}/originals`;

const sleeveSchema = z.string().regex(/^[A-Za-z0-9-]{1,32}$/u);
const staffIDSchema = z.string().min(1).max(64);
const requestIDSchema = z.string().regex(/^sr_[A-Za-z0-9]{1,64}$/u);

export const fileBodySchema = z.object({ request_id: requestIDSchema, sleeve: sleeveSchema }).strict();
export const shredAtIntakeBodySchema = z.object({ request_id: requestIDSchema, witness_id: staffIDSchema }).strict();
export const shredOriginalBodySchema = z.object({ request_id: requestIDSchema, witness_id: staffIDSchema }).strict();
export const shredPageBodySchema = z.object({ intake_id: z.string().min(1).max(80), scan_page: z.number().int().min(1).max(50), witness_id: staffIDSchema }).strict();
export const shredUnmatchedBodySchema = z.object({ intake_id: z.string().min(1).max(80), witness_id: staffIDSchema }).strict();
export const mailReleaseBodySchema = z.object({ request_id: requestIDSchema, tracking_number: z.string().regex(/^[A-Za-z0-9]{8,40}$/u) }).strict();

const SHRED_REASONS = ['delete_data', 'hold_expired', 'destroy_after_outcome', 'request_ended', 'test_page', 'duplicate', 'unmatched'] as const;

export const shredListItemSchema = z.object({
  kind: z.enum(['original', 'page', 'unmatched']),
  reason: z.enum(SHRED_REASONS),
  request_id: z.string().nullable(),
  intake_id: z.string().nullable(),
  scan_page: z.number().int().nullable(),
  sleeve: z.string().nullable(),
  due: z.string(),
});
export type ShredListItem = z.infer<typeof shredListItemSchema>;

export const releaseListItemSchema = z.object({
  request_id: z.string(), release_id: z.string(), sleeve: z.string().nullable(), legal_hold: z.boolean(), confirmed_at: z.string(),
});
export type ReleaseListItem = z.infer<typeof releaseListItemSchema>;

export const fileSheetItemSchema = z.object({
  request_id: z.string(), status: z.string(), disposition: z.enum(['destroy', 'hold']), legal_hold: z.boolean(), to_dispose: z.boolean(),
  sleeve: z.string().nullable(), original_status: z.string().nullable(), may_shred: z.boolean(),
});
export type FileSheetItem = z.infer<typeof fileSheetItemSchema>;
