-- Rows written by the production admin command have no older actor kind;
-- they are rewritten as the system before the narrower check returns.
UPDATE "audit_events" SET "actor_kind" = 'system' WHERE "actor_kind" = 'admin';
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_actor_kind";
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_kind" CHECK ("audit_events"."actor_kind" in ('api_key', 'account_user', 'staff', 'admin_dev', 'system'));
