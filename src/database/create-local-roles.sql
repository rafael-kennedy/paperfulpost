-- Local and CI only. Production login roles and passwords are created by
-- the first-deploy runbook, one per Worker, never from the repository.
-- pfp_admin_dev gets a login here and nowhere else: no deployed config
-- names it. The retired dev intake's login is dropped where an older setup
-- created it.
drop role if exists pfp_intake_dev_login;
do $$
declare
  pair text[];
begin
  foreach pair slice 1 in array array[
    array['pfp_app_login', 'pfp_app'],
    array['pfp_public_login', 'pfp_public'],
    array['pfp_queue_webhooks_login', 'pfp_queue_webhooks'],
    array['pfp_admin_dev_login', 'pfp_admin_dev'],
    array['pfp_purge_login', 'pfp_purge'],
    array['pfp_auth_login', 'pfp_auth'],
    array['pfp_provider_login', 'pfp_provider'],
    array['pfp_staff_login', 'pfp_staff'],
    array['pfp_deadlines_login', 'pfp_deadlines']
  ] loop
    if not exists (select 1 from pg_roles where rolname = pair[1]) then
      execute format('create role %I login password %L in role %I', pair[1], 'local', pair[2]);
    end if;
  end loop;
end
$$;
