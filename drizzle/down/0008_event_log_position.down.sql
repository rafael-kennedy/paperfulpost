-- Hand-written down migration for 0008_event_log_position (plan 0002,
-- Deviations, "Event log position"). Drops the transaction ID and its
-- index; the event list then falls back to (created_at, id) order, with the
-- late-commit gap this migration closed.
drop index if exists "events_position_idx";
alter table "events" drop column if exists "transaction_id";
