CREATE TABLE "intake_reviews" (
	"intake_id" text NOT NULL,
	"request_id" text NOT NULL,
	"answer" text NOT NULL,
	"blank_fields" integer[] NOT NULL,
	"custody_seq" integer NOT NULL,
	"reviewed_by" text NOT NULL,
	"reviewed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "intake_reviews_intake_id_request_id_pk" PRIMARY KEY("intake_id","request_id"),
	CONSTRAINT "intake_reviews_answer" CHECK ("intake_reviews"."answer" in ('signed', 'blank_field', 'content_mismatch', 'unreadable', 'refused')),
	CONSTRAINT "intake_reviews_blank_fields" CHECK (("intake_reviews"."answer" = 'blank_field') = (cardinality("intake_reviews"."blank_fields") > 0))
);
--> statement-breakpoint
ALTER TABLE "attestations" DROP CONSTRAINT "attestations_checklist";--> statement-breakpoint
ALTER TABLE "intake_pages" DROP CONSTRAINT "intake_pages_content_result";--> statement-breakpoint
ALTER TABLE "intake_pages" DROP CONSTRAINT "intake_pages_method";--> statement-breakpoint
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_postage_kind";--> statement-breakpoint
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_postmark_text";--> statement-breakpoint
ALTER TABLE "signature_fields" DROP CONSTRAINT "signature_fields_result";--> statement-breakpoint
ALTER TABLE "staff_roles" DROP CONSTRAINT "staff_roles_role";--> statement-breakpoint
ALTER TABLE "intake_pages" DROP CONSTRAINT "intake_pages_content_checked_by_staff_id_fk";
--> statement-breakpoint
ALTER TABLE "intake_reviews" ADD CONSTRAINT "intake_reviews_intake_id_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."intakes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_reviews" ADD CONSTRAINT "intake_reviews_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_reviews" ADD CONSTRAINT "intake_reviews_reviewed_by_staff_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attestations" DROP COLUMN "checklist";--> statement-breakpoint
ALTER TABLE "intake_pages" DROP COLUMN "crop_sha256";--> statement-breakpoint
ALTER TABLE "intake_pages" DROP COLUMN "content_result";--> statement-breakpoint
ALTER TABLE "intake_pages" DROP COLUMN "content_checked_by";--> statement-breakpoint
ALTER TABLE "intakes" DROP COLUMN "pickup_id";--> statement-breakpoint
DROP TABLE "pickups";--> statement-breakpoint
ALTER TABLE "intakes" DROP COLUMN "postmark_text";--> statement-breakpoint
ALTER TABLE "intakes" DROP COLUMN "postage_kind";--> statement-breakpoint
ALTER TABLE "intakes" DROP COLUMN "return_address_sealed";--> statement-breakpoint
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_method" CHECK ("intake_pages"."match_method" in ('qr', 'manual_code'));--> statement-breakpoint
-- A mark or a stamp is a signature.
UPDATE "signature_fields" SET "result" = 'signed' WHERE "result" = 'alternative_method';--> statement-breakpoint
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_result" CHECK ("signature_fields"."result" is null or "signature_fields"."result" in ('signed', 'blank', 'unclear'));--> statement-breakpoint
-- The four work roles become one: a person holding any of them now holds
-- staff, and one whose grants were all revoked gets nothing. The audit log
-- keeps the history of the old grants.
INSERT INTO "staff_roles" ("staff_id", "role", "granted_at")
SELECT "staff_id", 'staff', min("granted_at") FROM "staff_roles"
WHERE "role" in ('receiver', 'verifier', 'attester', 'custodian') AND "revoked_at" is null GROUP BY "staff_id";--> statement-breakpoint
DELETE FROM "staff_roles" WHERE "role" in ('receiver', 'verifier', 'attester', 'custodian');--> statement-breakpoint
ALTER TABLE "staff_roles" ADD CONSTRAINT "staff_roles_role" CHECK ("staff_roles"."role" in ('staff', 'admin'));