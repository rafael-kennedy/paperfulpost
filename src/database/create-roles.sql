-- Cluster-level roles (plan 0002, unit 1, role table). Idempotent; run
-- before migrations on every database server (local, test, production).
-- Never dropped by a down migration. pfp_intake_dev (unit 5p) exists in
-- every database, like pfp_admin_dev, but gets a login only locally.
do $$
declare
  role_name text;
begin
  foreach role_name in array array[
    'pfp_app', 'pfp_public', 'pfp_queue_webhooks', 'pfp_admin_dev', 'pfp_intake_dev', 'pfp_purge', 'definer_owner'
  ] loop
    if not exists (select 1 from pg_roles where rolname = role_name) then
      execute format('create role %I nologin noinherit', role_name);
    end if;
  end loop;
end
$$;
