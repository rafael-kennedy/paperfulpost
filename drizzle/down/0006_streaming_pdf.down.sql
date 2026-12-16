-- Hand-written down migration for 0006_streaming_pdf (plan 0002, Revision:
-- streaming upload and incremental stamping). Drops the stamped layout and
-- the skeleton key. Run it only once no request is incremental: such a
-- request's stamped object is a tail, not a PDF.
alter table "requests" drop constraint if exists "requests_stamped_layout";
alter table "requests" drop column if exists "stamped_layout";
alter table "files" drop column if exists "skeleton_object_key";
