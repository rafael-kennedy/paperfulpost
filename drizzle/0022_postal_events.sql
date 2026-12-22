CREATE TABLE "postal_events" (
	"request_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"facility_zip" text,
	"operation" text NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "postal_events_scan" UNIQUE NULLS NOT DISTINCT("request_id","occurred_at","operation","facility_zip"),
	CONSTRAINT "postal_events_kind" CHECK ("postal_events"."kind" in ('physical', 'logical'))
);
--> statement-breakpoint
ALTER TABLE "postal_events" ADD CONSTRAINT "postal_events_request_owner" FOREIGN KEY ("request_id","account_id","mode") REFERENCES "public"."requests"("id","account_id","mode") ON DELETE no action ON UPDATE no action;