// What the dashboard page reads of the go-live checklist
// (GET /dashboard/api/{mode}/go_live, legal-routes.ts).
import { z } from 'zod';

export const goLiveStatusSchema = z.object({
  live_ready: z.boolean(),
  live_mode_enabled: z.boolean(),
  frozen: z.boolean(),
  checklist: z.object({ legal_documents: z.boolean(), business_profile: z.boolean(), live_top_up: z.boolean() }),
});
export type GoLiveStatus = z.infer<typeof goLiveStatusSchema>;

export const legalDocumentListSchema = z.object({
  data: z.array(z.object({ id: z.string(), kind: z.enum(['terms', 'dpa', 'aup']), version: z.string(), url: z.url(), accepted: z.boolean() })),
});
export type LegalDocumentList = z.infer<typeof legalDocumentListSchema>;
