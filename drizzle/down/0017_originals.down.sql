-- Extension lines have no line of their own before this migration; a
-- request with more than one cannot keep them all under the old index.
DROP INDEX "request_charges_line_unique";
CREATE UNIQUE INDEX "request_charges_line_unique" ON "request_charges" USING btree ("request_id","line");
ALTER TABLE "requests" DROP CONSTRAINT "requests_closed";
ALTER TABLE "requests" DROP COLUMN "closed_at";
ALTER TABLE "intake_pages" DROP COLUMN "disposed_at";
-- These helpers take or return requests, intake_pages and originals rows,
-- so an older down file could not drop those tables; they are definitions,
-- recreated by the next apply.
DROP FUNCTION IF EXISTS app_caller_original(text) CASCADE;
DROP FUNCTION IF EXISTS app_intake_paper_pages(text) CASCADE;
DROP FUNCTION IF EXISTS app_request_ended(requests) CASCADE;
DROP FUNCTION IF EXISTS app_original_shred_reason(requests, timestamptz, text) CASCADE;
DROP FUNCTION IF EXISTS app_original_shred_due(requests, text, timestamptz) CASCADE;
DROP TABLE "originals";
