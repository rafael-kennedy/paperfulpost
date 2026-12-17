-- Plan 0003: the signer's city and state, plain for franchise planning,
-- live requests with an address only, erased by delete_data (the
-- deleted-data check now requires both null). Existing rows stay null (no
-- backfill). The expiry index serves the cleanup of expired idempotency
-- rows on claim.
ALTER TABLE "requests" DROP CONSTRAINT "requests_deleted_data";--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "signer_city" text;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "signer_state" char(2);--> statement-breakpoint
CREATE INDEX "idempotency_keys_expiry_idx" ON "idempotency_keys" USING btree ("account_id","mode","expires_at");--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_deleted_data" CHECK ("requests"."data_deleted_at" is null or (
    "requests"."signer_name_sealed" is null and "requests"."signer_address_sealed" is null and "requests"."metadata_sealed" is null
    and "requests"."name_hmac" is null and "requests"."address_hmac" is null and "requests"."signer_token_hmac" is null
    and "requests"."signer_link_hmac" is null and "requests"."pdf_token_hmac" is null
    and "requests"."signer_city" is null and "requests"."signer_state" is null));