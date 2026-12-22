// The balance as the dashboard reads it (GET /v1/balance, billing-routes.ts).
import { z } from 'zod';

export const balanceViewSchema = z.object({
  available: z.number().int(),
  refundable: z.number().int(),
  settled: z.object({ current_month: z.number().int(), all_time: z.number().int() }),
});
export type BalanceView = z.infer<typeof balanceViewSchema>;
