// What the staff Worker and the staff console page both need: the five
// roles, the API path and the shapes of its answers.
import { z } from 'zod';

export const STAFF_ROLES = ['receiver', 'verifier', 'attester', 'custodian', 'admin'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const STAFF_API_PATH = '/staff-api';

// The signed-in staff member, as GET /staff-api/me answers.
export const staffMemberSchema = z.object({
  staff_id: z.string().regex(/^stf_[A-Za-z0-9]{1,64}$/u),
  email: z.string(),
  roles: z.array(z.enum(STAFF_ROLES)),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;

export const staffErrorSchema = z.object({ error: z.string() });
