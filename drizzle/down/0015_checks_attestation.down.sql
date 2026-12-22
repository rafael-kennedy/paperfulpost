-- The check helpers return intake_pages and signature_fields rows, so an
-- older down file could not drop those tables; they are definitions,
-- recreated by the next apply.
DROP FUNCTION IF EXISTS app_intake_checked_pages(text, text) CASCADE;
DROP FUNCTION IF EXISTS app_intake_checked_fields(text, requests) CASCADE;
ALTER TABLE "signature_fields" DROP CONSTRAINT "signature_fields_result";
ALTER TABLE "signature_fields" DROP CONSTRAINT "signature_fields_checked";
ALTER TABLE "page_codes" DROP CONSTRAINT "page_codes_stamp_matrix";
ALTER TABLE "intake_pages" DROP CONSTRAINT "intake_pages_content_result";
ALTER TABLE "signature_fields" DROP CONSTRAINT "signature_fields_checked_by_staff_id_fk";
ALTER TABLE "intake_pages" DROP CONSTRAINT "intake_pages_content_checked_by_staff_id_fk";
DROP TABLE "attestations";
DROP INDEX "requests_owner_unique";
ALTER TABLE "signature_fields" DROP COLUMN "checked_by";
ALTER TABLE "page_codes" DROP COLUMN "stamp_matrix";
ALTER TABLE "intake_pages" DROP COLUMN "content_checked_by";
ALTER TABLE "intake_pages" DROP COLUMN "content_result";
-- An alternative method result has no narrower value; it reads as unclear.
UPDATE "signature_fields" SET "result" = 'unclear' WHERE "result" = 'alternative_method';
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_result" CHECK ("signature_fields"."result" is null or "signature_fields"."result" in ('signed', 'blank', 'unclear'));
