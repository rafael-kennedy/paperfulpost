-- Plan 0002, unit 5p: the dev intake's intakes and matched pages, and the
-- mailed letter's object key and tracking ID on each request.
CREATE TABLE "intake_pages" (
	"intake_id" text NOT NULL,
	"scan_page" integer NOT NULL,
	"request_id" text NOT NULL,
	"page" integer NOT NULL,
	"match_method" text NOT NULL,
	"crop_sha256" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intake_pages_intake_id_scan_page_pk" PRIMARY KEY("intake_id","scan_page"),
	CONSTRAINT "intake_pages_scan_page" CHECK ("intake_pages"."scan_page" between 1 and 50),
	CONSTRAINT "intake_pages_page" CHECK ("intake_pages"."page" >= 1),
	CONSTRAINT "intake_pages_method" CHECK (("intake_pages"."match_method" = 'qr' and "intake_pages"."crop_sha256" is not null) or ("intake_pages"."match_method" = 'manual_code' and "intake_pages"."crop_sha256" is null))
);
--> statement-breakpoint
CREATE TABLE "intakes" (
	"id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"request_id" text,
	"data_key_wrapped" text,
	"key_version" integer DEFAULT 1 NOT NULL,
	"sources" jsonb NOT NULL,
	"scan_page_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "intakes_id_prefix" CHECK ("intakes"."id" like 'itk\_%'),
	CONSTRAINT "intakes_mode" CHECK ("intakes"."mode" = 'test'),
	CONSTRAINT "intakes_state" CHECK ("intakes"."state" in ('open', 'completed', 'missing_page', 'discarded')),
	CONSTRAINT "intakes_scan_pages" CHECK ("intakes"."scan_page_count" between 1 and 50),
	CONSTRAINT "intakes_closed" CHECK (("intakes"."state" = 'open') = ("intakes"."closed_at" is null) and ("intakes"."state" = 'open') = ("intakes"."data_key_wrapped" is not null))
);
--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "letter_object_key" text;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "mail_tracking_id" text;--> statement-breakpoint
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_intake_id_intakes_id_fk" FOREIGN KEY ("intake_id") REFERENCES "public"."intakes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_pages" ADD CONSTRAINT "intake_pages_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intakes" ADD CONSTRAINT "intakes_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_letter" CHECK (("requests"."letter_object_key" is null and "requests"."mail_tracking_id" is null) or "requests"."delivery" in ('mail', 'mail_with_return_envelope'));