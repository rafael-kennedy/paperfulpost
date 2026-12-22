-- Default deny. Every table: RLS enabled and forced, no grant to any request
-- role, full access only for definer_owner (whose functions enforce the
-- rules). account-policies.sql then adds the account-and-mode reads and
-- writes for pfp_app.
do $$
declare
  t record;
  r text;
begin
  for t in
    select schemaname, tablename from pg_tables
    where schemaname = 'public' and tablename not like '\_\_%'
  loop
    execute format('alter table %I.%I enable row level security', t.schemaname, t.tablename);
    execute format('alter table %I.%I force row level security', t.schemaname, t.tablename);
    execute format('revoke all on %I.%I from public', t.schemaname, t.tablename);
    foreach r in array array['pfp_app', 'pfp_public', 'pfp_queue_webhooks', 'pfp_admin_dev', 'pfp_admin', 'pfp_intake_dev', 'pfp_purge', 'pfp_auth', 'pfp_provider', 'pfp_staff', 'pfp_deadlines'] loop
      execute format('revoke all on %I.%I from %I', t.schemaname, t.tablename, r);
    end loop;
    execute format('grant select, insert, update, delete on %I.%I to definer_owner', t.schemaname, t.tablename);
    execute format('create policy definer_owner_all on %I.%I to definer_owner using (true) with check (true)', t.schemaname, t.tablename);
  end loop;
end
$$;

grant usage on schema public to pfp_app, pfp_public, pfp_queue_webhooks, pfp_admin_dev, pfp_admin, pfp_intake_dev, pfp_purge, pfp_auth, pfp_provider, pfp_staff, pfp_deadlines, definer_owner;

-- The custody chain and the audit log are append-only to every role,
-- definer functions included. Only the purge role deletes, past
-- retention.
revoke update, delete, truncate on audit_events, custody_events from definer_owner;
-- The ledger likewise: definer functions append through ledger_append, and
-- a trigger in billing-functions.sql refuses update and delete even to the
-- table's owner.
revoke update, delete, truncate on ledger_entries from definer_owner;
grant select, delete on audit_events, custody_events to pfp_purge;
create policy purge_delete on audit_events for delete to pfp_purge using (true);
create policy purge_select on audit_events for select to pfp_purge using (true);
create policy purge_delete on custody_events for delete to pfp_purge using (true);
create policy purge_select on custody_events for select to pfp_purge using (true);
