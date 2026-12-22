CREATE TABLE "originals" (
	"request_id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"sleeve" text,
	"hold_until" timestamp with time zone,
	"filed_at" timestamp with time zone NOT NULL,
	"filed_by" text NOT NULL,
	"destroyed_at" timestamp with time zone,
	"destroyed_by" text,
	"witness_id" text,
	"release_id" text,
	"release_status" text,
	"release_address_sealed" text,
	"release_requested_at" timestamp with time zone,
	"release_confirmed_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"released_by" text,
	"tracking_number" text,
	"release_address_delete_due" timestamp with time zone,
	"bound_by" text,
	"bound_xact" text,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "originals_mode" CHECK ("originals"."mode" in ('test', 'live')),
	CONSTRAINT "originals_status" CHECK (("originals"."status" = 'held' and "originals"."sleeve" is not null and "originals"."destroyed_at" is null and "originals"."released_at" is null)
    or ("originals"."status" = 'destroyed' and "originals"."destroyed_at" is not null and "originals"."destroyed_by" is not null and "originals"."witness_id" is not null and "originals"."released_at" is null)
    or ("originals"."status" = 'released' and "originals"."released_at" is not null and "originals"."released_by" is not null and "originals"."tracking_number" is not null
      and "originals"."release_status" = 'mailed' and "originals"."destroyed_at" is null)),
	CONSTRAINT "originals_sleeve" CHECK ("originals"."sleeve" is null or "originals"."sleeve" ~ '^[A-Za-z0-9-]{1,32}$'),
	CONSTRAINT "originals_witness" CHECK ("originals"."witness_id" is null or "originals"."witness_id" <> "originals"."destroyed_by"),
	CONSTRAINT "originals_release" CHECK (("originals"."release_id" is null) = ("originals"."release_status" is null)
    and ("originals"."release_id" is null or ("originals"."release_id" like 'rel\_%' and "originals"."release_requested_at" is not null))
    and ("originals"."release_status" is null or "originals"."release_status" in ('pending', 'confirmed', 'mailed'))
    and (("originals"."release_status" in ('confirmed', 'mailed')) = ("originals"."release_confirmed_at" is not null))
    and ("originals"."release_status" is distinct from 'pending' or "originals"."release_address_sealed" is not null)),
	CONSTRAINT "originals_tracking" CHECK ("originals"."tracking_number" is null or "originals"."tracking_number" ~ '^[A-Za-z0-9]{8,40}$'),
	CONSTRAINT "originals_bound" CHECK (("originals"."bound_by" is null) = ("originals"."bound_xact" is null))
);
--> statement-breakpoint
DROP INDEX "request_charges_line_unique";--> statement-breakpoint
ALTER TABLE "intake_pages" ADD COLUMN "disposed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "originals" ADD CONSTRAINT "originals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "originals" ADD CONSTRAINT "originals_filed_by_staff_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "originals" ADD CONSTRAINT "originals_destroyed_by_staff_id_fk" FOREIGN KEY ("destroyed_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "originals" ADD CONSTRAINT "originals_witness_id_staff_id_fk" FOREIGN KEY ("witness_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "originals" ADD CONSTRAINT "originals_released_by_staff_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "originals" ADD CONSTRAINT "originals_bound_by_staff_id_fk" FOREIGN KEY ("bound_by") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "originals" ADD CONSTRAINT "originals_request_owner_fk" FOREIGN KEY ("request_id","account_id","mode") REFERENCES "public"."requests"("id","account_id","mode") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "originals_release_unique" ON "originals" USING btree ("release_id");--> statement-breakpoint
CREATE UNIQUE INDEX "request_charges_line_unique" ON "request_charges" USING btree ("request_id","line") WHERE "request_charges"."line" <> 'hold_extension';--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_closed" CHECK ("requests"."closed_at" is null or "requests"."status" = 'completed');