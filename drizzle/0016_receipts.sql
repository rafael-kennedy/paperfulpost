CREATE TABLE "receipt_addenda" (
	"request_id" text NOT NULL,
	"seq" integer NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"jws" text NOT NULL,
	"final_hash" text NOT NULL,
	"through_seq" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "receipt_addenda_pk" PRIMARY KEY("request_id","seq"),
	CONSTRAINT "receipt_addenda_mode" CHECK ("receipt_addenda"."mode" in ('test', 'live')),
	CONSTRAINT "receipt_addenda_seq" CHECK ("receipt_addenda"."seq" >= 1),
	CONSTRAINT "receipt_addenda_final_hash" CHECK ("receipt_addenda"."final_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"request_id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"jws" text NOT NULL,
	"final_hash" text NOT NULL,
	"through_seq" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "receipts_mode" CHECK ("receipts"."mode" in ('test', 'live')),
	CONSTRAINT "receipts_final_hash" CHECK ("receipts"."final_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "receipts_through_seq" CHECK ("receipts"."through_seq" >= 1)
);
--> statement-breakpoint
ALTER TABLE "receipt_addenda" ADD CONSTRAINT "receipt_addenda_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_addenda" ADD CONSTRAINT "receipt_addenda_request_owner_fk" FOREIGN KEY ("request_id","account_id","mode") REFERENCES "public"."requests"("id","account_id","mode") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_request_owner_fk" FOREIGN KEY ("request_id","account_id","mode") REFERENCES "public"."requests"("id","account_id","mode") ON DELETE no action ON UPDATE no action;