ALTER TABLE "requests" DROP CONSTRAINT "requests_deleted_documents";
ALTER TABLE "requests" DROP COLUMN "scans_deleted_at";
ALTER TABLE "requests" DROP COLUMN "documents_deleted_at";
-- These helpers take originals and top_ups rows, so the older down files
-- could not drop those tables; they are definitions, recreated by the next
-- apply.
DROP FUNCTION IF EXISTS app_original_hold_expiry_due(originals) CASCADE;
DROP FUNCTION IF EXISTS app_top_up_seven_year_due(top_ups) CASCADE;
