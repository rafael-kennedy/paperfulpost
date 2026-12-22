CREATE TABLE "account_exports" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"object_key" text NOT NULL,
	"size_bytes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"delete_due" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "account_exports_id_prefix" CHECK ("account_exports"."id" like 'exp\_%'),
	CONSTRAINT "account_exports_mode" CHECK ("account_exports"."mode" in ('test', 'live')),
	CONSTRAINT "account_exports_status" CHECK ("account_exports"."status" in ('building', 'ready', 'failed', 'too_large')),
	CONSTRAINT "account_exports_completed" CHECK (("account_exports"."status" = 'building') = ("account_exports"."completed_at" is null)
    and ("account_exports"."status" = 'ready') = ("account_exports"."size_bytes" is not null))
);
--> statement-breakpoint
ALTER TABLE "top_ups" ADD COLUMN "close_refund_cents" integer;--> statement-breakpoint
ALTER TABLE "top_ups" ADD COLUMN "close_fee_cents" integer;--> statement-breakpoint
ALTER TABLE "account_exports" ADD CONSTRAINT "account_exports_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_exports_account_idx" ON "account_exports" USING btree ("account_id","mode","created_at");--> statement-breakpoint
CREATE INDEX "account_exports_delete_due_idx" ON "account_exports" USING btree ("delete_due") WHERE "account_exports"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "top_ups" ADD CONSTRAINT "top_ups_close_refund" CHECK (("top_ups"."close_refund_cents" is null) = ("top_ups"."close_fee_cents" is null)
    and ("top_ups"."close_refund_cents" is null or ("top_ups"."status" = 'paid' and "top_ups"."close_refund_cents" > 0 and "top_ups"."close_fee_cents" >= 0
      and "top_ups"."refunded_cents" + "top_ups"."close_refund_cents" <= "top_ups"."amount_cents")));