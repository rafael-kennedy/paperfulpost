-- Self-serve accounts and money: account users, sessions and email
-- tokens; legal documents and acceptances; account freezes (one row per
-- hold, replacing accounts.frozen_at and frozen_reason, which nothing
-- wrote); the ledger, its cached balance and the spend counters; top-ups
-- and provider event IDs; Lob tracking events; the task outbox; the
-- close state; webhook secret rotation; spend caps. An account already
-- closed becomes close_state 'closed' before the close check is added.
CREATE TABLE "account_freezes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"reason" text NOT NULL,
	"dispute_id" text,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	"set_by" text NOT NULL,
	"lost_at" timestamp with time zone,
	"cleared_at" timestamp with time zone,
	CONSTRAINT "account_freezes_reason" CHECK ("account_freezes"."reason" in ('dispute', 'staff_suspension')),
	CONSTRAINT "account_freezes_dispute_id" CHECK (("account_freezes"."reason" = 'dispute') = ("account_freezes"."dispute_id" is not null)),
	CONSTRAINT "account_freezes_lost" CHECK ("account_freezes"."lost_at" is null or ("account_freezes"."reason" = 'dispute' and "account_freezes"."cleared_at" is null))
);
--> statement-breakpoint
CREATE TABLE "account_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"token_hmac" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"idle_expires_at" timestamp with time zone NOT NULL,
	"mfa_verified_at" timestamp with time zone,
	"step_up_at" timestamp with time zone,
	"second_factor_failures" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "account_sessions_id_prefix" CHECK ("account_sessions"."id" like 'ses\_%'),
	CONSTRAINT "account_sessions_failures" CHECK ("account_sessions"."second_factor_failures" >= 0),
	CONSTRAINT "account_sessions_expiry" CHECK ("account_sessions"."idle_expires_at" <= "account_sessions"."expires_at" and "account_sessions"."expires_at" > "account_sessions"."created_at")
);
--> statement-breakpoint
CREATE TABLE "account_users" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"email" text NOT NULL,
	"email_verified_at" timestamp with time zone NOT NULL,
	"password_hash" text NOT NULL,
	"mfa_secret_sealed" text,
	"mfa_key_version" integer,
	"mfa_enabled_at" timestamp with time zone,
	"mfa_last_step" bigint,
	"recovery_code_hmacs" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_users_id_prefix" CHECK ("account_users"."id" like 'usr\_%'),
	CONSTRAINT "account_users_email_lower" CHECK ("account_users"."email" = lower("account_users"."email") and "account_users"."email" like '%_@_%'),
	CONSTRAINT "account_users_mfa" CHECK ("account_users"."mfa_enabled_at" is null or ("account_users"."mfa_secret_sealed" is not null and "account_users"."mfa_key_version" is not null))
);
--> statement-breakpoint
CREATE TABLE "auth_email_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" text NOT NULL,
	"token_hmac" text NOT NULL,
	"user_id" text NOT NULL,
	"pending_email_sealed" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "auth_email_tokens_purpose" CHECK ("auth_email_tokens"."purpose" in ('reset', 'change_email')),
	CONSTRAINT "auth_email_tokens_pending_email" CHECK (("auth_email_tokens"."purpose" = 'change_email') = ("auth_email_tokens"."pending_email_sealed" is not null))
);
--> statement-breakpoint
CREATE TABLE "account_balances" (
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"available_cents" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_balances_pkey" PRIMARY KEY("account_id","mode"),
	CONSTRAINT "account_balances_mode" CHECK ("account_balances"."mode" in ('test', 'live'))
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"kind" text NOT NULL,
	"cents" integer NOT NULL,
	"request_id" text,
	"top_up_id" text,
	"provider_object_id" text,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_id_prefix" CHECK ("ledger_entries"."id" like 'le\_%'),
	CONSTRAINT "ledger_entries_mode" CHECK ("ledger_entries"."mode" in ('test', 'live')),
	CONSTRAINT "ledger_entries_kind_sign" CHECK (("ledger_entries"."kind" in ('top_up', 'refund', 'refund_to_card_failed', 'dispute_reversal') and "ledger_entries"."cents" > 0)
    or ("ledger_entries"."kind" in ('charge', 'refund_to_card', 'refund_owed', 'refund_fee', 'dispute', 'dispute_fee') and "ledger_entries"."cents" < 0)
    or ("ledger_entries"."kind" = 'settle' and "ledger_entries"."cents" > 0)
    or ("ledger_entries"."kind" = 'adjustment' and "ledger_entries"."cents" <> 0 and "ledger_entries"."reason" is not null)),
	CONSTRAINT "ledger_entries_request_kinds" CHECK ("ledger_entries"."kind" not in ('charge', 'refund', 'settle') or "ledger_entries"."request_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "spend_counters" (
	"counter" text NOT NULL,
	"account_id" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "spend_counters_pkey" PRIMARY KEY("counter","account_id","period_start"),
	CONSTRAINT "spend_counters_counter" CHECK ("spend_counters"."counter" in ('letter', 'verification', 'auth_email', 'signer_email', 'signer_email_live', 'signer_email_test')),
	CONSTRAINT "spend_counters_used" CHECK ("spend_counters"."used" >= 0)
);
--> statement-breakpoint
CREATE TABLE "legal_acceptances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"user_id" text,
	"document_id" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "legal_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"version" text NOT NULL,
	"content_sha256" text NOT NULL,
	"url" text NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	CONSTRAINT "legal_documents_kind" CHECK ("legal_documents"."kind" in ('terms', 'dpa', 'aup')),
	CONSTRAINT "legal_documents_id_prefix" CHECK ("legal_documents"."id" like "legal_documents"."kind" || '\_%'),
	CONSTRAINT "legal_documents_sha256" CHECK ("legal_documents"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "legal_documents_url" CHECK ("legal_documents"."url" like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "outbound_events" (
	"lob_event_id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"type" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "outbound_events_mode" CHECK ("outbound_events"."mode" in ('test', 'live')),
	CONSTRAINT "outbound_events_type" CHECK ("outbound_events"."type" like 'letter.%')
);
--> statement-breakpoint
CREATE TABLE "provider_events" (
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_events_pkey" PRIMARY KEY("provider","event_id"),
	CONSTRAINT "provider_events_provider" CHECK ("provider_events"."provider" in ('stripe', 'lob'))
);
--> statement-breakpoint
CREATE TABLE "top_ups" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"checkout_session_id" text,
	"payment_intent_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"dispute_status" text,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	CONSTRAINT "top_ups_id_prefix" CHECK ("top_ups"."id" like 'tu\_%'),
	CONSTRAINT "top_ups_mode" CHECK ("top_ups"."mode" in ('test', 'live')),
	CONSTRAINT "top_ups_status" CHECK ("top_ups"."status" in ('pending', 'paid', 'expired')),
	CONSTRAINT "top_ups_paid" CHECK (("top_ups"."status" = 'paid') = ("top_ups"."paid_at" is not null) and ("top_ups"."status" <> 'paid' or "top_ups"."payment_intent_id" is not null)),
	CONSTRAINT "top_ups_dispute_status" CHECK ("top_ups"."dispute_status" is null or ("top_ups"."status" = 'paid' and "top_ups"."dispute_status" in ('open', 'won', 'warning_closed', 'lost'))),
	CONSTRAINT "top_ups_amounts" CHECK ("top_ups"."amount_cents" > 0 and "top_ups"."refunded_cents" >= 0 and "top_ups"."refunded_cents" <= "top_ups"."amount_cents")
);
--> statement-breakpoint
CREATE TABLE "task_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"task" text NOT NULL,
	"subject_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"enqueued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	CONSTRAINT "task_outbox_mode" CHECK ("task_outbox"."mode" in ('test', 'live')),
	CONSTRAINT "task_outbox_task" CHECK (("task_outbox"."task" = 'send_letter' and "task_outbox"."subject_id" like 'sr\_%')
    or ("task_outbox"."task" = 'close_account' and "task_outbox"."subject_id" = "task_outbox"."account_id"))
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "website" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "use_case" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "close_state" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "closing_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "letters_monthly_global" integer DEFAULT 450 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "letters_monthly_account" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "letters_alert_at" integer DEFAULT 400 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "verifications_monthly_global" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "verifications_monthly_account" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "auth_emails_daily_global" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "signer_emails_daily_global" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "signer_emails_monthly_account_live" integer DEFAULT 500 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "signer_emails_monthly_account_test" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "top_up_minimum_cents" integer DEFAULT 2500 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "top_up_maximum_cents" integer DEFAULT 200000 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_settings" ADD COLUMN "refund_fee_deducted" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "previous_secret_wrapped" text;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "previous_key_version" integer;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "previous_secret_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account_freezes" ADD CONSTRAINT "account_freezes_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_sessions" ADD CONSTRAINT "account_sessions_user_id_account_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."account_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_sessions" ADD CONSTRAINT "account_sessions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_users" ADD CONSTRAINT "account_users_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_email_tokens" ADD CONSTRAINT "auth_email_tokens_user_id_account_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."account_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_balances" ADD CONSTRAINT "account_balances_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_top_up_id_top_ups_id_fk" FOREIGN KEY ("top_up_id") REFERENCES "public"."top_ups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_acceptances" ADD CONSTRAINT "legal_acceptances_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_acceptances" ADD CONSTRAINT "legal_acceptances_user_id_account_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."account_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_acceptances" ADD CONSTRAINT "legal_acceptances_document_id_legal_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."legal_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_events" ADD CONSTRAINT "outbound_events_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_events" ADD CONSTRAINT "outbound_events_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "top_ups" ADD CONSTRAINT "top_ups_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_outbox" ADD CONSTRAINT "task_outbox_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_freezes_dispute_unique" ON "account_freezes" USING btree ("dispute_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_freezes_open_suspension_unique" ON "account_freezes" USING btree ("account_id") WHERE "account_freezes"."reason" = 'staff_suspension' and "account_freezes"."cleared_at" is null;--> statement-breakpoint
CREATE INDEX "account_freezes_open_idx" ON "account_freezes" USING btree ("account_id") WHERE "account_freezes"."cleared_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "account_sessions_token_unique" ON "account_sessions" USING btree ("token_hmac");--> statement-breakpoint
CREATE INDEX "account_sessions_user_idx" ON "account_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_users_account_unique" ON "account_users" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_users_email_unique" ON "account_users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_email_tokens_token_unique" ON "auth_email_tokens" USING btree ("token_hmac");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_entries_provider_object_unique" ON "ledger_entries" USING btree ("kind","provider_object_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries" USING btree ("account_id","mode","created_at");--> statement-breakpoint
CREATE INDEX "ledger_entries_request_idx" ON "ledger_entries" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "legal_acceptances_account_document_unique" ON "legal_acceptances" USING btree ("account_id","document_id");--> statement-breakpoint
CREATE INDEX "legal_acceptances_user_idx" ON "legal_acceptances" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "legal_documents_kind_version_unique" ON "legal_documents" USING btree ("kind","version");--> statement-breakpoint
CREATE INDEX "outbound_events_request_idx" ON "outbound_events" USING btree ("request_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "top_ups_checkout_session_unique" ON "top_ups" USING btree ("checkout_session_id");--> statement-breakpoint
CREATE INDEX "top_ups_account_idx" ON "top_ups" USING btree ("account_id","mode","created_at");--> statement-breakpoint
CREATE INDEX "top_ups_payment_intent_idx" ON "top_ups" USING btree ("payment_intent_id");--> statement-breakpoint
CREATE INDEX "task_outbox_undispatched_idx" ON "task_outbox" USING btree ("enqueued_at") WHERE "task_outbox"."dispatched_at" is null;--> statement-breakpoint
ALTER TABLE "accounts" DROP COLUMN "frozen_at";--> statement-breakpoint
ALTER TABLE "accounts" DROP COLUMN "frozen_reason";--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_website_https" CHECK ("accounts"."website" is null or "accounts"."website" like 'https://%');--> statement-breakpoint
UPDATE "accounts" SET "close_state" = 'closed', "closing_at" = "closed_at" WHERE "closed_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_close_state" CHECK (("accounts"."close_state" is null and "accounts"."closing_at" is null and "accounts"."closed_at" is null)
    or ("accounts"."close_state" = 'closing' and "accounts"."closing_at" is not null and "accounts"."closed_at" is null)
    or ("accounts"."close_state" = 'closed' and "accounts"."closing_at" is not null and "accounts"."closed_at" is not null));--> statement-breakpoint
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_caps" CHECK (least("platform_settings"."letters_monthly_global", "platform_settings"."letters_monthly_account", "platform_settings"."letters_alert_at", "platform_settings"."verifications_monthly_global",
    "platform_settings"."verifications_monthly_account", "platform_settings"."auth_emails_daily_global", "platform_settings"."signer_emails_daily_global", "platform_settings"."signer_emails_monthly_account_live",
    "platform_settings"."signer_emails_monthly_account_test") >= 0);--> statement-breakpoint
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_top_up_range" CHECK ("platform_settings"."top_up_minimum_cents" > 0 and "platform_settings"."top_up_minimum_cents" <= "platform_settings"."top_up_maximum_cents");--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_previous_secret" CHECK (("webhook_endpoints"."previous_secret_wrapped" is null) = ("webhook_endpoints"."previous_key_version" is null)
    and ("webhook_endpoints"."previous_secret_wrapped" is null) = ("webhook_endpoints"."previous_secret_expires_at" is null));