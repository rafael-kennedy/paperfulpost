-- Hand-written down migration for 0001_api (plan 0002, unit 2). Events
-- whose snapshot delete_data removed keep an unopenable marker, since the
-- old schema has no way to say "deleted".
drop index if exists "requests_file_unique";
update "events" set "snapshot_sealed" = 'deleted' where "snapshot_sealed" is null;
alter table "events" alter column "snapshot_sealed" set not null;
