-- Cluster-level roles (role table). Idempotent; run
-- before migrations on every database server (local, test, production).
-- Never dropped by a down migration. pfp_auth is the auth Worker's role,
-- pfp_provider the Stripe and Lob webhooks' and the task consumer's; both
-- reach rows only through definer functions. pfp_staff is the staff
-- Worker's role: no table grants, only staff_* definer functions.
-- pfp_deadlines is the deadlines Worker's: deadline_* functions, and only
-- the one request deadline_request_bind binds.
-- pfp_intake_dev exists in
-- every database, like pfp_admin_dev, but gets a login only locally.
do $$
declare
  role_name text;
begin
  foreach role_name in array array[
    'pfp_app', 'pfp_public', 'pfp_queue_webhooks', 'pfp_admin_dev', 'pfp_intake_dev', 'pfp_purge', 'pfp_auth', 'pfp_provider', 'pfp_staff', 'pfp_deadlines', 'definer_owner'
  ] loop
    if not exists (select 1 from pg_roles where rolname = role_name) then
      execute format('create role %I nologin noinherit', role_name);
    end if;
  end loop;
end
$$;
