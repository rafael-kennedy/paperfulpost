-- Hand-written down migration for 0010_money_core. Drops every table the
-- up file creates and the columns and checks it adds, and restores the
-- unused accounts.frozen_at and frozen_reason columns empty. Revert the
-- code commit too: the definition files name these tables.
drop table if exists "task_outbox";
drop table if exists "outbound_events";
drop table if exists "ledger_entries";
drop table if exists "account_balances";
drop table if exists "spend_counters";
drop table if exists "provider_events";
drop table if exists "top_ups";
drop table if exists "legal_acceptances";
drop table if exists "legal_documents";
-- cascade drops the auth definer functions that return or take these rows.
drop table if exists "auth_email_tokens" cascade;
drop table if exists "account_sessions" cascade;
drop table if exists "account_users";
drop table if exists "account_freezes";
alter table "webhook_endpoints" drop constraint if exists "webhook_endpoints_previous_secret";
alter table "webhook_endpoints" drop column if exists "previous_secret_wrapped";
alter table "webhook_endpoints" drop column if exists "previous_key_version";
alter table "webhook_endpoints" drop column if exists "previous_secret_expires_at";
alter table "platform_settings" drop constraint if exists "platform_settings_caps";
alter table "platform_settings" drop constraint if exists "platform_settings_top_up_range";
alter table "platform_settings" drop column if exists "letters_monthly_global";
alter table "platform_settings" drop column if exists "letters_monthly_account";
alter table "platform_settings" drop column if exists "letters_alert_at";
alter table "platform_settings" drop column if exists "verifications_monthly_global";
alter table "platform_settings" drop column if exists "verifications_monthly_account";
alter table "platform_settings" drop column if exists "auth_emails_daily_global";
alter table "platform_settings" drop column if exists "signer_emails_daily_global";
alter table "platform_settings" drop column if exists "signer_emails_monthly_account_live";
alter table "platform_settings" drop column if exists "signer_emails_monthly_account_test";
alter table "platform_settings" drop column if exists "top_up_minimum_cents";
alter table "platform_settings" drop column if exists "top_up_maximum_cents";
alter table "platform_settings" drop column if exists "refund_fee_deducted";
alter table "accounts" drop constraint if exists "accounts_close_state";
alter table "accounts" drop constraint if exists "accounts_website_https";
alter table "accounts" drop column if exists "website";
alter table "accounts" drop column if exists "use_case";
alter table "accounts" drop column if exists "close_state";
alter table "accounts" drop column if exists "closing_at";
alter table "accounts" add column if not exists "frozen_at" timestamp with time zone;
alter table "accounts" add column if not exists "frozen_reason" text;
