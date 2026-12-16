-- Hand-written down migration for 0006_prototype_loop (plan 0002, unit
-- 5p). Drops the intake tables and the letter columns. Remove the letters'
-- stored objects first; their keys are lost with the columns.
alter table "requests" drop constraint if exists "requests_letter";
alter table "requests" drop column if exists "mail_tracking_id";
alter table "requests" drop column if exists "letter_object_key";
drop table if exists "intake_pages";
-- cascade drops the intake definer functions that take an intakes row;
-- they are definitions, recreated by the next apply.
drop table if exists "intakes" cascade;
