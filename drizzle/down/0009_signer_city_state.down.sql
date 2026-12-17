-- Hand-written down migration for 0009_signer_city_state (plan 0003).
-- Restores the deleted-data check without the city and state columns,
-- then drops the columns, the idempotency route column and the
-- idempotency expiry index. Revert the code
-- commit too: request_delete_data in requests-functions.sql names them.
alter table "requests" drop constraint if exists "requests_deleted_data";
drop index if exists "idempotency_keys_expiry_idx";
alter table "idempotency_keys" drop column if exists "route";
alter table "requests" drop column if exists "signer_city";
alter table "requests" drop column if exists "signer_state";
alter table "requests" add constraint "requests_deleted_data" check ("requests"."data_deleted_at" is null or (
    "requests"."signer_name_sealed" is null and "requests"."signer_address_sealed" is null and "requests"."metadata_sealed" is null
    and "requests"."name_hmac" is null and "requests"."address_hmac" is null and "requests"."signer_token_hmac" is null
    and "requests"."signer_link_hmac" is null and "requests"."pdf_token_hmac" is null));
