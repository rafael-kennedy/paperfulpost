// What the dashboard reads of account export and close
// (account-export-routes.ts, account-close-routes.ts).
import { z } from 'zod';

export const accountExportViewSchema = z.object({ id: z.string(), size_bytes: z.number(), expires: z.string() });

export const accountCloseCheckSchema = z.object({
  held_originals: z.array(z.object({ signature_request: z.string(), release: z.object({ id: z.string(), status: z.string().nullable() }).nullable() })),
});
export type AccountCloseCheck = z.infer<typeof accountCloseCheckSchema>;

export const accountCloseStartedSchema = z.object({ close_state: z.literal('closing') });
