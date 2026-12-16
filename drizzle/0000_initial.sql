CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"index_key_wrapped" text NOT NULL,
	"index_key_version" integer DEFAULT 1 NOT NULL,
	"api_version" text DEFAULT '2027-01-15' NOT NULL,
	"features" text[] DEFAULT '{}'::text[] NOT NULL,
	"support_contact" text,
	"low_balance_cents" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"frozen_at" timestamp with time zone,
	"frozen_reason" text,
	CONSTRAINT "accounts_id_prefix" CHECK ("accounts"."id" like 'acct\_%'),
	CONSTRAINT "accounts_features_known" CHECK ("accounts"."features" <@ array['traceability', 'email_delivery']::text[])
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"name" text NOT NULL,
	"key_hmac" text NOT NULL,
	"key_hint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "api_keys_mode" CHECK ("api_keys"."mode" in ('test', 'live')),
	CONSTRAINT "api_keys_id_prefix" CHECK ("api_keys"."id" like 'key\_%')
);
--> statement-breakpoint
CREATE TABLE "embed_origins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"origin" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "embed_origins_mode" CHECK ("embed_origins"."mode" in ('test', 'live')),
	CONSTRAINT "embed_origins_shape" CHECK ("embed_origins"."origin" ~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$'),
	CONSTRAINT "embed_origins_http_local_test" CHECK ("embed_origins"."origin" like 'https://%' or ("embed_origins"."mode" = 'test' and "embed_origins"."origin" ~ '^http://localhost(:[0-9]{1,5})?$'))
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_id" text,
	"account_id" text,
	"mode" text,
	"action" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"related_ids" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "audit_events_actor_kind" CHECK ("audit_events"."actor_kind" in ('api_key', 'admin_dev', 'system')),
	CONSTRAINT "audit_events_action_code" CHECK ("audit_events"."action" ~ '^AUDIT_[A-Z0-9_]+$'),
	CONSTRAINT "audit_events_mode" CHECK ("audit_events"."mode" is null or "audit_events"."mode" in ('test', 'live'))
);
--> statement-breakpoint
CREATE TABLE "price_list" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"line" text NOT NULL,
	"cents" integer NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	CONSTRAINT "price_list_cents" CHECK ("price_list"."cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "request_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"line" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_cents" integer NOT NULL,
	"cents" integer NOT NULL,
	"state" text DEFAULT 'refundable' NOT NULL,
	"settles_on" text NOT NULL,
	"settled_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_charges_mode" CHECK ("request_charges"."mode" in ('test', 'live')),
	CONSTRAINT "request_charges_amounts" CHECK ("request_charges"."quantity" >= 1 and "request_charges"."unit_cents" >= 0 and "request_charges"."cents" >= 0),
	CONSTRAINT "request_charges_state" CHECK (("request_charges"."state" = 'refundable' and "request_charges"."settled_at" is null and "request_charges"."refunded_at" is null)
    or ("request_charges"."state" = 'settled' and "request_charges"."settled_at" is not null and "request_charges"."refunded_at" is null)
    or ("request_charges"."state" = 'refunded' and "request_charges"."refunded_at" is not null and "request_charges"."settled_at" is null))
);
--> statement-breakpoint
CREATE TABLE "custody_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chain" text NOT NULL,
	"seq" integer NOT NULL,
	"request_id" text,
	"account_id" text,
	"mode" text,
	"type" text NOT NULL,
	"actor" text NOT NULL,
	"role" text,
	"body" jsonb NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "custody_events_mode" CHECK ("custody_events"."mode" is null or "custody_events"."mode" in ('test', 'live')),
	CONSTRAINT "custody_events_seq" CHECK ("custody_events"."seq" >= 1)
);
--> statement-breakpoint
CREATE TABLE "event_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"enqueued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone,
	CONSTRAINT "event_outbox_mode" CHECK ("event_outbox"."mode" in ('test', 'live'))
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"type" text NOT NULL,
	"object_id" text NOT NULL,
	"request_id" text,
	"snapshot_sealed" text NOT NULL,
	"api_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_mode" CHECK ("events"."mode" in ('test', 'live')),
	CONSTRAINT "events_id_prefix" CHECK ("events"."id" like 'evt\_%')
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"purpose" text NOT NULL,
	"object_key" text,
	"sha256" text NOT NULL,
	"page_count" integer NOT NULL,
	"byte_size" integer NOT NULL,
	"data_key_wrapped" text NOT NULL,
	"key_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "files_mode" CHECK ("files"."mode" in ('test', 'live')),
	CONSTRAINT "files_purpose" CHECK ("files"."purpose" in ('document', 'scan')),
	CONSTRAINT "files_id_prefix" CHECK ("files"."id" like 'file\_%'),
	CONSTRAINT "files_sizes" CHECK ("files"."page_count" >= 0 and "files"."byte_size" >= 0),
	CONSTRAINT "files_deleted_has_no_object" CHECK ("files"."deleted_at" is null or "files"."object_key" is null)
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"key" text NOT NULL,
	"request_sha256" text NOT NULL,
	"response_status" integer,
	"request_id" text,
	"response_sealed" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_keys_mode" CHECK ("idempotency_keys"."mode" in ('test', 'live')),
	CONSTRAINT "idempotency_keys_key_length" CHECK (length("idempotency_keys"."key") between 1 and 255)
);
--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"clock_override_allowed" boolean DEFAULT false NOT NULL,
	"live_mode_enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_settings_single_row" CHECK ("platform_settings"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "request_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"api_key_id" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"status" integer NOT NULL,
	"request_ref" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_logs_mode" CHECK ("request_logs"."mode" in ('test', 'live')),
	CONSTRAINT "request_logs_path_has_no_query" CHECK (position('?' in "request_logs"."path") = 0),
	CONSTRAINT "request_logs_method" CHECK ("request_logs"."method" in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE'))
);
--> statement-breakpoint
CREATE TABLE "metadata_index" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"entry_hmac" text NOT NULL,
	CONSTRAINT "metadata_index_mode" CHECK ("metadata_index"."mode" in ('test', 'live'))
);
--> statement-breakpoint
CREATE TABLE "page_codes" (
	"code_hmac" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"page" integer NOT NULL,
	"hint_hmac" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_codes_mode" CHECK ("page_codes"."mode" in ('test', 'live')),
	CONSTRAINT "page_codes_page" CHECK ("page_codes"."page" >= 1)
);
--> statement-breakpoint
CREATE TABLE "requests" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"status_detail" text,
	"outcome" text,
	"delivery" text DEFAULT 'link' NOT NULL,
	"branding" text DEFAULT 'standard' NOT NULL,
	"attestation" boolean DEFAULT false NOT NULL,
	"disposition" text DEFAULT 'destroy' NOT NULL,
	"hold_days" integer,
	"scan_retention_days" integer DEFAULT 365 NOT NULL,
	"keep_envelope_image" boolean DEFAULT false NOT NULL,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"file_id" text,
	"webhook_endpoint_id" text,
	"page_count" integer NOT NULL,
	"stamped_object_key" text,
	"data_key_wrapped" text NOT NULL,
	"key_version" integer DEFAULT 1 NOT NULL,
	"signer_token_hmac" text,
	"pdf_token_hmac" text,
	"links_issued_at" timestamp with time zone,
	"signer_name_sealed" text,
	"signer_address_sealed" text,
	"name_hmac" text,
	"address_hmac" text,
	"metadata_sealed" text,
	"result_scan_file_id" text,
	"api_version" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"canceled_at" timestamp with time zone,
	"data_deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "requests_mode" CHECK ("requests"."mode" in ('test', 'live')),
	CONSTRAINT "requests_id_prefix" CHECK ("requests"."id" like 'sr\_%'),
	CONSTRAINT "requests_status_detail" CHECK (("requests"."status", coalesce("requests"."status_detail", '')) in (
    ('awaiting_signer', 'printing'), ('awaiting_signer', 'in_mail'), ('awaiting_signer', 'delivered'), ('awaiting_signer', 'return_in_mail'),
    ('processing', 'received'), ('processing', 'checking'), ('processing', 'attesting'),
    ('requires_action', 'content_mismatch'), ('requires_action', 'missing_page'), ('requires_action', 'blank_field'),
    ('requires_action', 'undeliverable'), ('requires_action', 'unreadable'),
    ('completed', ''), ('expired', ''),
    ('canceled', 'by_caller'), ('canceled', 'by_staff'), ('canceled', 'lob_failure'), ('canceled', 'account_closed'))),
	CONSTRAINT "requests_outcome" CHECK (("requests"."status" = 'completed') = ("requests"."outcome" is not null)
    and ("requests"."outcome" is null or "requests"."outcome" in ('signed', 'refused', 'rejected'))),
	CONSTRAINT "requests_delivery" CHECK ("requests"."delivery" in ('link', 'mail', 'mail_with_return_envelope', 'email')),
	CONSTRAINT "requests_branding" CHECK ("requests"."branding" in ('standard', 'unbranded')),
	CONSTRAINT "requests_disposition" CHECK (("requests"."disposition" = 'destroy' and "requests"."hold_days" is null)
    or ("requests"."disposition" = 'hold' and "requests"."hold_days" between 30 and 2555)),
	CONSTRAINT "requests_scan_retention" CHECK ("requests"."scan_retention_days" between 30 and 2555),
	CONSTRAINT "requests_page_count" CHECK ("requests"."page_count" between 1 and 30),
	CONSTRAINT "requests_deleted_data" CHECK ("requests"."data_deleted_at" is null or (
    "requests"."signer_name_sealed" is null and "requests"."signer_address_sealed" is null and "requests"."metadata_sealed" is null
    and "requests"."name_hmac" is null and "requests"."address_hmac" is null and "requests"."signer_token_hmac" is null
    and "requests"."pdf_token_hmac" is null and "requests"."stamped_object_key" is null))
);
--> statement-breakpoint
CREATE TABLE "signature_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"position" integer NOT NULL,
	"source" text NOT NULL,
	"kind" text DEFAULT 'sign' NOT NULL,
	"label" text,
	"anchor_text" text,
	"page" integer NOT NULL,
	"x" real NOT NULL,
	"y" real NOT NULL,
	"width" real NOT NULL,
	"height" real NOT NULL,
	"result" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signature_fields_mode" CHECK ("signature_fields"."mode" in ('test', 'live')),
	CONSTRAINT "signature_fields_source" CHECK ("signature_fields"."source" in ('tag', 'anchor', 'rect', 'appended')),
	CONSTRAINT "signature_fields_kind" CHECK ("signature_fields"."kind" in ('sign', 'date')),
	CONSTRAINT "signature_fields_anchor" CHECK (("signature_fields"."source" = 'anchor') = ("signature_fields"."anchor_text" is not null)),
	CONSTRAINT "signature_fields_rect" CHECK ("signature_fields"."page" >= 1 and "signature_fields"."width" > 0 and "signature_fields"."height" > 0 and "signature_fields"."x" >= 0 and "signature_fields"."y" >= 0),
	CONSTRAINT "signature_fields_result" CHECK ("signature_fields"."result" is null or "signature_fields"."result" in ('signed', 'blank', 'unclear'))
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"outbox_id" uuid NOT NULL,
	"endpoint_id" text NOT NULL,
	"event_id" text NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_status_code" integer,
	"payload_sealed" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_deliveries_mode" CHECK ("webhook_deliveries"."mode" in ('test', 'live')),
	CONSTRAINT "webhook_deliveries_status" CHECK ("webhook_deliveries"."status" in ('pending', 'succeeded', 'failed')),
	CONSTRAINT "webhook_deliveries_attempts" CHECK ("webhook_deliveries"."attempts" between 0 and 11)
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"mode" text NOT NULL,
	"url" text NOT NULL,
	"secret_wrapped" text NOT NULL,
	"secret_key_version" integer DEFAULT 1 NOT NULL,
	"payload_style" text DEFAULT 'rich' NOT NULL,
	"enabled_events" text[] DEFAULT '{}'::text[] NOT NULL,
	"static_ip" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "webhook_endpoints_mode" CHECK ("webhook_endpoints"."mode" in ('test', 'live')),
	CONSTRAINT "webhook_endpoints_style" CHECK ("webhook_endpoints"."payload_style" in ('rich', 'doorbell')),
	CONSTRAINT "webhook_endpoints_https" CHECK ("webhook_endpoints"."url" like 'https://%'),
	CONSTRAINT "webhook_endpoints_id_prefix" CHECK ("webhook_endpoints"."id" like 'we\_%')
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embed_origins" ADD CONSTRAINT "embed_origins_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_charges" ADD CONSTRAINT "request_charges_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_charges" ADD CONSTRAINT "request_charges_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_events" ADD CONSTRAINT "custody_events_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_outbox" ADD CONSTRAINT "event_outbox_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_outbox" ADD CONSTRAINT "event_outbox_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_logs" ADD CONSTRAINT "request_logs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_index" ADD CONSTRAINT "metadata_index_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_index" ADD CONSTRAINT "metadata_index_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_codes" ADD CONSTRAINT "page_codes_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_codes" ADD CONSTRAINT "page_codes_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_webhook_endpoint_id_webhook_endpoints_id_fk" FOREIGN KEY ("webhook_endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_result_scan_file_id_files_id_fk" FOREIGN KEY ("result_scan_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signature_fields" ADD CONSTRAINT "signature_fields_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_outbox_id_event_outbox_id_fk" FOREIGN KEY ("outbox_id") REFERENCES "public"."event_outbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpoint_id_webhook_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_hmac_unique" ON "api_keys" USING btree ("key_hmac");--> statement-breakpoint
CREATE INDEX "api_keys_account_idx" ON "api_keys" USING btree ("account_id","mode");--> statement-breakpoint
CREATE UNIQUE INDEX "embed_origins_unique" ON "embed_origins" USING btree ("account_id","mode","origin");--> statement-breakpoint
CREATE INDEX "audit_events_at_idx" ON "audit_events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_events_action_idx" ON "audit_events" USING btree ("action","at");--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_line_from_unique" ON "price_list" USING btree ("line","effective_from");--> statement-breakpoint
CREATE INDEX "request_charges_account_idx" ON "request_charges" USING btree ("account_id","mode","state");--> statement-breakpoint
CREATE UNIQUE INDEX "request_charges_line_unique" ON "request_charges" USING btree ("request_id","line");--> statement-breakpoint
CREATE UNIQUE INDEX "custody_events_chain_seq_unique" ON "custody_events" USING btree ("chain","seq");--> statement-breakpoint
CREATE INDEX "custody_events_request_idx" ON "custody_events" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_outbox_event_unique" ON "event_outbox" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_outbox_undispatched_idx" ON "event_outbox" USING btree ("enqueued_at") WHERE "event_outbox"."dispatched_at" is null;--> statement-breakpoint
CREATE INDEX "events_account_idx" ON "events" USING btree ("account_id","mode","created_at","id");--> statement-breakpoint
CREATE INDEX "files_account_idx" ON "files" USING btree ("account_id","mode","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_keys_unique" ON "idempotency_keys" USING btree ("account_id","mode","key");--> statement-breakpoint
CREATE INDEX "request_logs_account_idx" ON "request_logs" USING btree ("account_id","mode","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_index_entry_unique" ON "metadata_index" USING btree ("request_id","entry_hmac");--> statement-breakpoint
CREATE INDEX "metadata_index_lookup_idx" ON "metadata_index" USING btree ("account_id","mode","entry_hmac");--> statement-breakpoint
CREATE UNIQUE INDEX "page_codes_page_unique" ON "page_codes" USING btree ("request_id","page");--> statement-breakpoint
CREATE INDEX "requests_account_idx" ON "requests" USING btree ("account_id","mode","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "requests_signer_token_unique" ON "requests" USING btree ("signer_token_hmac");--> statement-breakpoint
CREATE UNIQUE INDEX "requests_pdf_token_unique" ON "requests" USING btree ("pdf_token_hmac");--> statement-breakpoint
CREATE UNIQUE INDEX "signature_fields_position_unique" ON "signature_fields" USING btree ("request_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_outbox_endpoint_unique" ON "webhook_deliveries" USING btree ("outbox_id","endpoint_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due_idx" ON "webhook_deliveries" USING btree ("next_attempt_at") WHERE "webhook_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "webhook_endpoints_account_idx" ON "webhook_endpoints" USING btree ("account_id","mode");