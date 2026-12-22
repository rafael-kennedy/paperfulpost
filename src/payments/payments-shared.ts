import { z } from 'zod';

// Where Stripe Checkout sends the browser back, with mode, top_up and
// checkout (success or cancel) in the query: the dashboard's balance
// screen.
export const TOP_UP_RETURN_PATH = '/balance';

// The amounts the balance screen offers; any amount the platform's bounds
// allow can be typed.
export const TOP_UP_PRESET_CENTS = [2500, 10_000, 50_000] as const;

export const topUpViewSchema = z.object({
  id: z.string(), amount_cents: z.number().int(), status: z.enum(['pending', 'paid', 'expired']),
  dispute_status: z.enum(['open', 'won', 'warning_closed', 'lost']).nullable(), created: z.string(), checkout_url: z.string().nullable(),
});
export type TopUpView = z.infer<typeof topUpViewSchema>;
export const topUpListSchema = z.object({ data: z.array(topUpViewSchema) });
