-- The dropped values are gone: the pickups table and the old columns come
-- back empty, and old checks that empty values break come back NOT VALID.
ALTER TABLE "staff_roles" DROP CONSTRAINT "staff_roles_role";
-- Staff become receivers; the other three roles are granted again by hand.
UPDATE "staff_roles" SET "role" = 'receiver' WHERE "role" = 'staff';
ALTER TABLE "staff_roles" ADD CONSTRAINT "staff_roles_role" CHECK ("staff_roles"."role" in ('receiver', 'verifier', 'attester', 'custodian', 'admin'));
ALTER TABLE "signature_fields" DROP CONSTRAINT "signature_fields_result";
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_result" CHECK ("signature_fields"."result" is null or "signature_fields"."result" in ('signed', 'blank', 'unclear', 'alternative_method'));
CREATE TABLE "pickups" (
	"id" text PRIMARY KEY NOT NULL,
	"box" text NOT NULL,
	"picked_up_at" timestamp with time zone NOT NULL,
	"envelope_count" integer NOT NULL,
	"staff_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pickups_id_prefix" CHECK ("pickups"."id" like 'pku\_%'),
	CONSTRAINT "pickups_box" CHECK (length("pickups"."box") between 1 and 64),
	CONSTRAINT "pickups_envelope_count" CHECK ("pickups"."envelope_count" between 0 and 1000)
);
ALTER TABLE "pickups" ADD CONSTRAINT "pickups_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "intakes" ADD COLUMN "pickup_id" text;
ALTER TABLE "intakes" ADD COLUMN "postmark_text" text;
ALTER TABLE "intakes" ADD COLUMN "postage_kind" text;
ALTER TABLE "intakes" ADD COLUMN "return_address_sealed" text;
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_pickup_id_pickups_id_fk" FOREIGN KEY ("pickup_id") REFERENCES "public"."pickups"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_postage_kind" CHECK ("intakes"."postage_kind" is null or "intakes"."postage_kind" in ('stamp', 'meter', 'permit', 'prepaid_label', 'other'));
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_postmark_text" CHECK ("intakes"."postmark_text" is null or length("intakes"."postmark_text") <= 200);
ALTER TABLE "intake_pages" ADD COLUMN "crop_sha256" text;
ALTER TABLE "intake_pages" ADD COLUMN "content_result" text;
ALTER TABLE "intake_pages" ADD COLUMN "content_checked_by" text;
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_content_checked_by_staff_id_fk" FOREIGN KEY ("content_checked_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "intake_pages" DROP CONSTRAINT "intake_pages_method";
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_method" CHECK (("intake_pages"."match_method" = 'qr' and "intake_pages"."crop_sha256" is not null) or ("intake_pages"."match_method" = 'manual_code' and "intake_pages"."crop_sha256" is null)) NOT VALID;
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_content_result" CHECK (("intake_pages"."content_result" is null or "intake_pages"."content_result" in ('matches', 'differs'))
    and ("intake_pages"."content_result" is null) = ("intake_pages"."content_checked_by" is null));
ALTER TABLE "attestations" ADD COLUMN "checklist" jsonb DEFAULT '{"examined_original": true}'::jsonb NOT NULL;
ALTER TABLE "attestations" ALTER COLUMN "checklist" DROP DEFAULT;
ALTER TABLE "attestations" ADD CONSTRAINT "attestations_checklist" CHECK (jsonb_typeof("attestations"."checklist") = 'object' and ("attestations"."checklist"->>'examined_original') = 'true');
DROP TABLE "intake_reviews";
