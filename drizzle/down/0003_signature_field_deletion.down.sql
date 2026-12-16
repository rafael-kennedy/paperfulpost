-- Hand-written down migration for 0003_signature_field_deletion (plan
-- 0002, verify-06). The old check wants anchor text on every anchor field,
-- so a deleted one gets an unopenable marker; the old schema has no way to
-- say "deleted".
alter table "signature_fields" drop constraint if exists "signature_fields_anchor";
alter table "signature_fields" drop constraint if exists "signature_fields_deleted_data";
update "signature_fields" set "anchor_text" = 'deleted' where "source" = 'anchor' and "anchor_text" is null;
alter table "signature_fields" drop column if exists "data_deleted_at";
alter table "signature_fields" add constraint "signature_fields_anchor" check (("signature_fields"."source" = 'anchor') = ("signature_fields"."anchor_text" is not null));
