-- Plan 0002, unit 4: a delivery attempt in flight carries claimed_at, so a
-- second copy of its queue message sends nothing and a crashed attempt can
-- be taken again after 2 minutes.
ALTER TABLE "webhook_deliveries" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_claim" CHECK ("webhook_deliveries"."claimed_at" is null or ("webhook_deliveries"."status" = 'pending' and "webhook_deliveries"."attempts" >= 1));
