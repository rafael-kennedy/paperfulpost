-- The real intake: pickups, envelopes with no mode and several requests,
-- the claim, the split into derived scans, test pages and duplicates.
-- A closed dev intake already removed its objects; its sources are cleared
-- so the key rule holds.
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
--> statement-breakpoint
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_mode";--> statement-breakpoint
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_state";--> statement-breakpoint
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_closed";--> statement-breakpoint
ALTER TABLE "intakes" DROP CONSTRAINT "intakes_request_id_requests_id_fk";
--> statement-breakpoint
ALTER TABLE "intake_pages" ADD COLUMN "derived_scan_file_id" text;--> statement-breakpoint
ALTER TABLE "intake_pages" ADD COLUMN "duplicate" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "intake_pages" ADD COLUMN "test_page" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "intake_pages" ADD COLUMN "shred_due" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "pickup_id" text;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "envelope_object_key" text;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "postmark_date" date;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "postmark_text" text;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "postage_kind" text;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "return_address_sealed" text;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "received_by" text;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "assigned_to" text;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "scanned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "intakes" ADD COLUMN "upload_delete_due" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pickups" ADD CONSTRAINT "pickups_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_derived_scan_file_id_files_id_fk" FOREIGN KEY ("derived_scan_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_pickup_id_pickups_id_fk" FOREIGN KEY ("pickup_id") REFERENCES "public"."pickups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_received_by_staff_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_assigned_to_staff_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "intakes_one_claim_each" ON "intakes" USING btree ("assigned_to") WHERE "intakes"."assigned_to" is not null;--> statement-breakpoint
ALTER TABLE "intakes" DROP COLUMN "mode";--> statement-breakpoint
ALTER TABLE "intakes" DROP COLUMN "request_id";--> statement-breakpoint
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_kind" CHECK (not ("intake_pages"."duplicate" and "intake_pages"."test_page") and ("intake_pages"."test_page" = false or "intake_pages"."derived_scan_file_id" is null));--> statement-breakpoint
UPDATE "intakes" SET "sources" = '[]'::jsonb WHERE "data_key_wrapped" IS NULL;--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_key_held" CHECK ("intakes"."data_key_wrapped" is not null or ("intakes"."envelope_object_key" is null and "intakes"."sources" = '[]'::jsonb));--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_claim" CHECK (("intakes"."assigned_to" is null) = ("intakes"."assigned_at" is null) and ("intakes"."closed_at" is null or "intakes"."assigned_to" is null));--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_postage_kind" CHECK ("intakes"."postage_kind" is null or "intakes"."postage_kind" in ('stamp', 'meter', 'permit', 'prepaid_label', 'other'));--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_postmark_text" CHECK ("intakes"."postmark_text" is null or length("intakes"."postmark_text") <= 200);--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_state" CHECK ("intakes"."state" in ('open', 'split', 'unmatched', 'completed', 'missing_page', 'discarded'));--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_closed" CHECK (("intakes"."state" in ('completed', 'missing_page', 'discarded')) = ("intakes"."closed_at" is not null));