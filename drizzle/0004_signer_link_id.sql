-- Plan 0002, verify-13 (V13-3): the signer URL's path names a random
-- link ID, stored only as its HMAC and rotated with the tokens. A signer
-- link issued before this migration has no link ID, so its page no longer
-- opens; POST /v1/signature_requests/{id}/signer_link issues a new one.
-- No link has been issued outside local development.
ALTER TABLE "requests" DROP CONSTRAINT "requests_deleted_data";--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "signer_link_hmac" text;--> statement-breakpoint
CREATE UNIQUE INDEX "requests_signer_link_unique" ON "requests" USING btree ("signer_link_hmac");--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_deleted_data" CHECK ("requests"."data_deleted_at" is null or (
    "requests"."signer_name_sealed" is null and "requests"."signer_address_sealed" is null and "requests"."metadata_sealed" is null
    and "requests"."name_hmac" is null and "requests"."address_hmac" is null and "requests"."signer_token_hmac" is null
    and "requests"."signer_link_hmac" is null and "requests"."pdf_token_hmac" is null));