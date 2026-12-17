-- Plan 0002, Deviations, "Event log position". Each event records the ID of
-- the transaction that wrote it, and GET /v1/events lists by
-- (transaction_id, created_at, id) below the oldest running transaction, so
-- a late commit can no longer land behind a cursor. Existing rows all take
-- this migration's ID: they keep their order among themselves and sort
-- before every later event, so a cursor issued before it stays valid.
ALTER TABLE "events" ADD COLUMN "transaction_id" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
CREATE INDEX "events_position_idx" ON "events" USING btree ("account_id","mode","transaction_id","created_at","id");