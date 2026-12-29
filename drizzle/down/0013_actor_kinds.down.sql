-- Rows written by account users and staff have no older actor kind;
-- they are rewritten as the system before the narrower check returns.
UPDATE "audit_events" SET "actor_kind" = 'system', "actor_id" = NULL WHERE "actor_kind" in ('account_user', 'staff');
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_actor_kind";
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_kind" CHECK ("audit_events"."actor_kind" in ('api_key', 'admin_dev', 'system'));
