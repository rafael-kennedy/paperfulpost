ALTER TABLE "signature_fields" DROP CONSTRAINT "signature_fields_anchor";--> statement-breakpoint
ALTER TABLE "signature_fields" ADD COLUMN "data_deleted_at" timestamp with time zone;--> statement-breakpoint
-- Hand-added (plan 0002, verify-06, V6-3): fields of a request whose data
-- was already deleted lose their caller text now, as delete_data does from
-- here on.
UPDATE "signature_fields" f SET "label" = NULL, "anchor_text" = NULL, "data_deleted_at" = r."data_deleted_at"
  FROM "requests" r WHERE r."id" = f."request_id" AND r."data_deleted_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_deleted_data" CHECK ("signature_fields"."data_deleted_at" is null or ("signature_fields"."label" is null and "signature_fields"."anchor_text" is null));--> statement-breakpoint
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_anchor" CHECK (case when "signature_fields"."source" = 'anchor' then "signature_fields"."anchor_text" is not null or "signature_fields"."data_deleted_at" is not null else "signature_fields"."anchor_text" is null end);