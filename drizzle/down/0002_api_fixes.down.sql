-- Hand-written down migration for 0002_api_fixes (plan 0002, verify-03).
-- Rows written under the new rules are brought back to the old ones first:
-- a deleted file whose object is still pending loses its key column value
-- (the old check wanted no object key on a deleted file; the object itself
-- is left for the retention purge), a deleted file gets an unopenable key
-- marker, "{*}" becomes the old empty list, and a stamped object key of a
-- request with deleted data is cleared as the old check required.
alter table "webhook_endpoints" drop constraint if exists "webhook_endpoints_enabled_events";
alter table "webhook_endpoints" drop constraint if exists "webhook_endpoints_metadata_key";
alter table "requests" drop constraint if exists "requests_deleted_data";
alter table "files" drop constraint if exists "files_live_has_key";
alter table "files" drop constraint if exists "files_deleted_has_no_key";
alter table "embed_origins" drop constraint if exists "embed_origins_http_local_test";
alter table "embed_origins" drop constraint if exists "embed_origins_shape";
alter table "embed_origins" drop constraint if exists "embed_origins_port";
alter table "webhook_endpoints" drop column if exists "metadata_sealed";
alter table "webhook_endpoints" drop column if exists "key_version";
alter table "webhook_endpoints" drop column if exists "data_key_wrapped";
alter table "files" drop column if exists "metadata_sealed";
update "webhook_endpoints" set "enabled_events" = '{}'::text[] where "enabled_events" = '{*}'::text[];
alter table "webhook_endpoints" alter column "enabled_events" set default '{}'::text[];
update "files" set "object_key" = null where "deleted_at" is not null;
update "files" set "data_key_wrapped" = 'deleted' where "data_key_wrapped" is null;
alter table "files" alter column "data_key_wrapped" set not null;
update "requests" set "stamped_object_key" = null where "data_deleted_at" is not null;
alter table "requests" add constraint "requests_deleted_data" check ("requests"."data_deleted_at" is null or (
    "requests"."signer_name_sealed" is null and "requests"."signer_address_sealed" is null and "requests"."metadata_sealed" is null
    and "requests"."name_hmac" is null and "requests"."address_hmac" is null and "requests"."signer_token_hmac" is null
    and "requests"."pdf_token_hmac" is null and "requests"."stamped_object_key" is null));
alter table "files" add constraint "files_deleted_has_no_object" check ("files"."deleted_at" is null or "files"."object_key" is null);
alter table "embed_origins" add constraint "embed_origins_shape" check ("embed_origins"."origin" ~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?$');
alter table "embed_origins" add constraint "embed_origins_http_local_test" check ("embed_origins"."origin" like 'https://%' or ("embed_origins"."mode" = 'test' and "embed_origins"."origin" ~ '^http://localhost(:[0-9]{1,5})?$'));
