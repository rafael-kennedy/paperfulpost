-- Hand-written down migration for 0004_signer_link_id (plan 0002,
-- verify-13, V13-3). Restores the deleted-data check without the link ID
-- column, then drops the column and its index.
alter table "requests" drop constraint if exists "requests_deleted_data";
drop index if exists "requests_signer_link_unique";
alter table "requests" drop column if exists "signer_link_hmac";
alter table "requests" add constraint "requests_deleted_data" check ("requests"."data_deleted_at" is null or (
    "requests"."signer_name_sealed" is null and "requests"."signer_address_sealed" is null and "requests"."metadata_sealed" is null
    and "requests"."name_hmac" is null and "requests"."address_hmac" is null and "requests"."signer_token_hmac" is null
    and "requests"."pdf_token_hmac" is null));
