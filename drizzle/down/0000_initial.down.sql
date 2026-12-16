-- Hand-written down migration for 0000_initial (plan 0002, unit 1). Drops
-- every table the migration created. Policies, functions and triggers are
-- repeatable definitions and go with their tables. Roles are cluster-level
-- and are never dropped by a migration.

drop table if exists "webhook_deliveries" cascade;
drop table if exists "event_outbox" cascade;
drop table if exists "events" cascade;
drop table if exists "request_charges" cascade;
drop table if exists "price_list" cascade;
drop table if exists "metadata_index" cascade;
drop table if exists "page_codes" cascade;
drop table if exists "signature_fields" cascade;
drop table if exists "requests" cascade;
drop table if exists "webhook_endpoints" cascade;
drop table if exists "files" cascade;
drop table if exists "idempotency_keys" cascade;
drop table if exists "custody_events" cascade;
drop table if exists "audit_events" cascade;
drop table if exists "request_logs" cascade;
drop table if exists "embed_origins" cascade;
drop table if exists "api_keys" cascade;
drop table if exists "platform_settings" cascade;
drop table if exists "accounts" cascade;
