-- Refused while any intake page is a live request's, or any intake is in
-- a state the dev intake did not have: those cannot become test intakes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "intake_pages" p JOIN "requests" r ON r."id" = p."request_id" WHERE r."mode" = 'live') THEN
    RAISE EXCEPTION 'live intake pages exist';
  END IF;
  IF EXISTS (SELECT 1 FROM "intakes" WHERE "state" IN ('split', 'unmatched')) THEN
    RAISE EXCEPTION 'split or unmatched intakes exist';
  END IF;
END
$$;
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_closed";
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_state";
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_postmark_text";
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_postage_kind";
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_claim";
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_key_held";
ALTER TABLE "intake_pages" DROP CONSTRAINT "intake_pages_kind";
DROP INDEX "intakes_one_claim_each";
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_assigned_to_staff_id_fk";
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_received_by_staff_id_fk";
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_pickup_id_pickups_id_fk";
ALTER TABLE "intake_pages" DROP CONSTRAINT "intake_pages_derived_scan_file_id_files_id_fk";
ALTER TABLE "intakes" ADD COLUMN "mode" text DEFAULT 'test' NOT NULL;
ALTER TABLE "intakes" ADD COLUMN "request_id" text;
UPDATE "intakes" i SET "request_id" = (SELECT p."request_id" FROM "intake_pages" p WHERE p."intake_id" = i."id" ORDER BY p."scan_page" LIMIT 1);
UPDATE "intakes" SET "data_key_wrapped" = NULL WHERE "state" <> 'open';
ALTER TABLE "intakes" DROP COLUMN "upload_delete_due";
ALTER TABLE "intakes" DROP COLUMN "scanned_at";
ALTER TABLE "intakes" DROP COLUMN "assigned_at";
ALTER TABLE "intakes" DROP COLUMN "assigned_to";
ALTER TABLE "intakes" DROP COLUMN "received_by";
ALTER TABLE "intakes" DROP COLUMN "return_address_sealed";
ALTER TABLE "intakes" DROP COLUMN "postage_kind";
ALTER TABLE "intakes" DROP COLUMN "postmark_text";
ALTER TABLE "intakes" DROP COLUMN "postmark_date";
ALTER TABLE "intakes" DROP COLUMN "envelope_object_key";
ALTER TABLE "intakes" DROP COLUMN "pickup_id";
ALTER TABLE "intake_pages" DROP COLUMN "shred_due";
ALTER TABLE "intake_pages" DROP COLUMN "test_page";
ALTER TABLE "intake_pages" DROP COLUMN "duplicate";
ALTER TABLE "intake_pages" DROP COLUMN "derived_scan_file_id";
DROP TABLE "pickups";
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_mode" CHECK ("intakes"."mode" = 'test');
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_state" CHECK ("intakes"."state" in ('open', 'completed', 'missing_page', 'discarded'));
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_closed" CHECK (("intakes"."state" = 'open') = ("intakes"."closed_at" is null) and ("intakes"."state" = 'open') = ("intakes"."data_key_wrapped" is not null));
