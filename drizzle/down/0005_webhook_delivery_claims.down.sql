-- Hand-written down migration for 0005_webhook_delivery_claims (plan 0002,
-- unit 4). Drops the in-flight claim and its check.
alter table "webhook_deliveries" drop constraint if exists "webhook_deliveries_claim";
alter table "webhook_deliveries" drop column if exists "claimed_at";
