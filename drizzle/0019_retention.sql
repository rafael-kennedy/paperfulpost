ALTER TABLE "requests" ADD COLUMN "documents_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "scans_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_deleted_documents" CHECK ("requests"."documents_deleted_at" is null or (
    "requests"."signer_name_sealed" is null and "requests"."signer_address_sealed" is null and "requests"."name_hmac" is null and "requests"."address_hmac" is null
    and "requests"."signer_city" is null and "requests"."signer_state" is null));