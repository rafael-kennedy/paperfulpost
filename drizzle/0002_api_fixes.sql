ALTER TABLE "embed_origins" DROP CONSTRAINT "embed_origins_shape";--> statement-breakpoint
ALTER TABLE "embed_origins" DROP CONSTRAINT "embed_origins_http_local_test";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_deleted_has_no_object";--> statement-breakpoint
ALTER TABLE "requests" DROP CONSTRAINT "requests_deleted_data";--> statement-breakpoint
ALTER TABLE "files" ALTER COLUMN "data_key_wrapped" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ALTER COLUMN "enabled_events" SET DEFAULT '{*}'::text[];--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "metadata_sealed" text;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "data_key_wrapped" text;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "key_version" integer;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "metadata_sealed" text;--> statement-breakpoint
-- Hand-added (plan 0002, verify-03): rows written under the old rules are
-- brought to the new ones before the checks are added. A deleted file's key
-- is dropped (V3-4), an empty enabled_events meant every type (V3-5), and a
-- default port is dropped from an embed origin (V3-11).
UPDATE "files" SET "data_key_wrapped" = NULL WHERE "deleted_at" IS NOT NULL;--> statement-breakpoint
UPDATE "webhook_endpoints" SET "enabled_events" = '{*}'::text[] WHERE cardinality("enabled_events") = 0;--> statement-breakpoint
UPDATE "embed_origins" SET "origin" = regexp_replace("origin", ':(443|80)$', '') WHERE "origin" ~ '^https://[^:]+:443$' OR "origin" ~ '^http://[^:]+:80$';--> statement-breakpoint
ALTER TABLE "embed_origins" ADD CONSTRAINT "embed_origins_port" CHECK (coalesce(substring("embed_origins"."origin" from ':([0-9]{1,5})$')::integer, 1) <= 65535
    and "embed_origins"."origin" !~ '^https://[^:]+:443$' and "embed_origins"."origin" !~ '^http://[^:]+:80$');--> statement-breakpoint
ALTER TABLE "embed_origins" ADD CONSTRAINT "embed_origins_shape" CHECK ("embed_origins"."origin" ~ '^https?://[a-z0-9.-]+(:[1-9][0-9]{0,4})?$');--> statement-breakpoint
ALTER TABLE "embed_origins" ADD CONSTRAINT "embed_origins_http_local_test" CHECK ("embed_origins"."origin" like 'https://%' or ("embed_origins"."mode" = 'test' and "embed_origins"."origin" ~ '^http://localhost(:[1-9][0-9]{0,4})?$'));--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_deleted_has_no_key" CHECK ("files"."deleted_at" is null or ("files"."data_key_wrapped" is null and "files"."metadata_sealed" is null));--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_live_has_key" CHECK ("files"."deleted_at" is not null or "files"."data_key_wrapped" is not null);--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_deleted_data" CHECK ("requests"."data_deleted_at" is null or (
    "requests"."signer_name_sealed" is null and "requests"."signer_address_sealed" is null and "requests"."metadata_sealed" is null
    and "requests"."name_hmac" is null and "requests"."address_hmac" is null and "requests"."signer_token_hmac" is null
    and "requests"."pdf_token_hmac" is null));--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_metadata_key" CHECK ("webhook_endpoints"."metadata_sealed" is null or ("webhook_endpoints"."data_key_wrapped" is not null and "webhook_endpoints"."key_version" is not null));--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_enabled_events" CHECK (cardinality("webhook_endpoints"."enabled_events") >= 1 and ('*' <> all("webhook_endpoints"."enabled_events") or cardinality("webhook_endpoints"."enabled_events") = 1));