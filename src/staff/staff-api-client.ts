// The staff console page's one fetch boundary (a recorded rule 29
// exception like signer-api-client.ts). Same-origin requests, which
// Cloudflare Access and the Worker's own JWT check let through only for a
// signed-in staff member; every answer is parsed with the shared schema
// before the page sees it.
import { STAFF_API_PATH, staffErrorSchema, staffMemberSchema, type StaffMember } from '@/staff/staff-shared';

export type StaffMemberCall = { readonly kind: 'ok'; readonly staff: StaffMember } | { readonly kind: 'error'; readonly code: string };

export async function fetchStaffMember(): Promise<StaffMemberCall> {
  try {
    const response = await fetch(`${STAFF_API_PATH}/me`, { credentials: 'same-origin' });
    const body: unknown = await response.json().catch(() => null);
    const staff = staffMemberSchema.safeParse(body);
    if (response.ok && staff.success) return { kind: 'ok', staff: staff.data };
    const error = staffErrorSchema.safeParse(body);
    return { kind: 'error', code: error.success ? error.data.error : 'ERR_INTERNAL' };
  } catch {
    return { kind: 'error', code: 'ERR_INTERNAL' };
  }
}
