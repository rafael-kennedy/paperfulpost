// Webhook endpoints and deliveries as the dashboard reads them from the
// dashboard API.
import { z } from 'zod';

export const webhookEndpointViewSchema = z.object({
  id: z.string(), url: z.string(), created: z.string(), enabled_events: z.array(z.string()), secret: z.string().nullable(),
});
export type WebhookEndpointView = z.infer<typeof webhookEndpointViewSchema>;

export const webhookSecretRotatedSchema = z.object({ secret: z.string(), previous_secret_expires: z.string() });

export const webhookDeliveryViewSchema = z.object({
  id: z.string(), event: z.string(), event_type: z.string(), status: z.enum(['pending', 'succeeded', 'failed']), attempts: z.number(),
  last_status_code: z.number().nullable(), next_attempt: z.string().nullable(), created: z.string(),
});
export type WebhookDeliveryView = z.infer<typeof webhookDeliveryViewSchema>;
