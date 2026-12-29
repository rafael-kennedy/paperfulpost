-- The verifier's checks and the attester's look: a content result per
-- intake page, who checked each signature field (and the alternative
-- method result), the stamped page's transform on each page code, and the
-- attestations table, held to its request's account and mode.
CREATE UNIQUE INDEX "requests_owner_unique" ON "requests" USING btree ("id","account_id","mode");--> statement-breakpoint
CREATE TABLE "attestations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"intake_id" text NOT NULL,
	"staff_id" text NOT NULL,
	"checklist" jsonb NOT NULL,
	"outcome" text NOT NULL,
	"attested_at" timestamp with time zone NOT NULL,
	CONSTRAINT "attestations_mode" CHECK ("attestations"."mode" in ('test', 'live')),
	CONSTRAINT "attestations_outcome" CHECK ("attestations"."outcome" in ('no_sign_of_printing', 'printed', 'alternative_method')),
	CONSTRAINT "attestations_checklist" CHECK (jsonb_typeof("attestations"."checklist") = 'object' and ("attestations"."checklist"->>'examined_original') = 'true')
);
--> statement-breakpoint
ALTER TABLE "signature_fields" DROP CONSTRAINT "signature_fields_result";--> statement-breakpoint
ALTER TABLE "intake_pages" ADD COLUMN "content_result" text;--> statement-breakpoint
ALTER TABLE "intake_pages" ADD COLUMN "content_checked_by" text;--> statement-breakpoint
ALTER TABLE "page_codes" ADD COLUMN "stamp_matrix" real[] DEFAULT '{1,0,0,1,0,0}' NOT NULL;--> statement-breakpoint
ALTER TABLE "signature_fields" ADD COLUMN "checked_by" text;--> statement-breakpoint
ALTER TABLE "attestations" ADD CONSTRAINT "attestations_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attestations" ADD CONSTRAINT "attestations_intake_id_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."intakes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attestations" ADD CONSTRAINT "attestations_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attestations" ADD CONSTRAINT "attestations_request_owner_fk" FOREIGN KEY ("request_id","account_id","mode") REFERENCES "public"."requests"("id","account_id","mode") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attestations_request_unique" ON "attestations" USING btree ("request_id");--> statement-breakpoint
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_content_checked_by_staff_id_fk" FOREIGN KEY ("content_checked_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_checked_by_staff_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_content_result" CHECK (("intake_pages"."content_result" is null or "intake_pages"."content_result" in ('matches', 'differs'))
    and ("intake_pages"."content_result" is null) = ("intake_pages"."content_checked_by" is null));--> statement-breakpoint
ALTER TABLE "page_codes" ADD CONSTRAINT "page_codes_stamp_matrix" CHECK (array_length("page_codes"."stamp_matrix", 1) = 6);--> statement-breakpoint
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_checked" CHECK (("signature_fields"."result" is null) = ("signature_fields"."checked_by" is null));--> statement-breakpoint
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_result" CHECK ("signature_fields"."result" is null or "signature_fields"."result" in ('signed', 'blank', 'unclear', 'alternative_method'));
