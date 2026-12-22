// The admin's console calls (staff Worker, admin role) and the production
// admin command's arguments: paths, body schemas and reason codes. The
// database checks every code again (src/admin/admin-functions.sql).
import { z } from 'zod';
import { STAFF_API_PATH, STAFF_ROLES } from '@/staff/staff-shared';

export const ADMIN_API_PATH = `${STAFF_API_PATH}/admin`;

export const SUSPENSION_REASON_CODES = ['abuse', 'aup_violation', 'fraud', 'other'] as const;
export const ADJUSTMENT_REASON_CODES = ['billing_error', 'goodwill', 'processor_fee', 'other'] as const;
export const ACCOUNT_FEATURES = ['traceability', 'email_delivery'] as const;

// A staff cancel is by_staff (ours, the fee comes back) unless the account
// asked staff to cancel for it.
export const STAFF_CANCEL_DETAILS = ['by_staff', 'by_caller'] as const;

// The unmatched search's bound: candidate accounts searched in one vault
// call (staff_unmatched_matches shows at most 10 results).
export const UNMATCHED_MAX_ACCOUNTS = 200;

const accountIDSchema = z.string().regex(/^acct_[A-Za-z0-9]{1,64}$/u);
const staffIDSchema = z.string().regex(/^stf_[A-Za-z0-9]{1,64}$/u);
const staffRoleSchema = z.enum(STAFF_ROLES);

export const grantRoleBodySchema = z.object({ email: z.string().min(3).max(254), role: staffRoleSchema }).strict();
export const revokeRoleBodySchema = z.object({ staff_id: staffIDSchema, role: staffRoleSchema }).strict();
export const clearSubjectBodySchema = z.object({ staff_id: staffIDSchema }).strict();
export const suspendBodySchema = z.object({ account_id: accountIDSchema, reason_code: z.enum(SUSPENSION_REASON_CODES) }).strict();
export const unsuspendBodySchema = z.object({ account_id: accountIDSchema }).strict();
export const cancelBodySchema = z.object({ status_detail: z.enum(STAFF_CANCEL_DETAILS).default('by_staff') }).strict();
export const legalHoldBodySchema = z.object({ hold: z.boolean() }).strict();
// The name travels only in this POST body, never in a URL.
export const unmatchedSearchBodySchema = z.object({ signer_name: z.string().trim().min(1).max(200), page_count: z.number().int().min(1).max(50) }).strict();
export const createTestAccountBodySchema = z.object({ name: z.string().trim().min(1).max(200) }).strict();

export const staffMemberRowSchema = z.object({
  staff_id: z.string(), email: z.string().nullable(), bound: z.boolean(), disabled: z.boolean(), roles: z.array(z.string()),
});

export const unmatchedIntakeSchema = z.object({
  intake_id: z.string(), created: z.string(), scan_page_count: z.number().int(), held: z.boolean(), held_by_me: z.boolean(),
});

// The search's answer: too_many_candidates when the bound is hit, so the
// admin narrows it; otherwise at most 10 matches.
export const unmatchedSearchResultSchema = z.discriminatedUnion('result', [
  z.object({ result: z.literal('too_many_candidates') }),
  z.object({ result: z.literal('searched'), matches: z.array(z.object({ request_id: z.string(), account_id: z.string(), created: z.string() })) }),
]);
export type UnmatchedSearchResult = z.infer<typeof unmatchedSearchResultSchema>;

// A refund owed by hand: refund_id is the failed refund's provider ID.
export const refundOwedItemSchema = z.object({
  entry_id: z.string(), account_id: z.string(), amount_cents: z.number().int(), top_up_id: z.string().nullable(),
  refund_id: z.string().nullable(), created: z.string(),
});
export type RefundOwedItem = z.infer<typeof refundOwedItemSchema>;

export const testAccountSchema = z.object({ account_id: z.string(), api_key_id: z.string(), api_key: z.string() });
