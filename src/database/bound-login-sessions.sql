-- Session limits for every login of a request role, the pfp_ roles
-- without a login of their own (verify-34, V34-4).
-- runInTransaction sets the same limits per transaction, but a session
-- that skips it (a script, an operator's psql as a Worker login, a future
-- purge) would otherwise hold the event list's horizon, and so every
-- account's GET /v1/events, for as long as it likes (plan 0002,
-- Deviations, "Event log position"). Role settings apply to the login
-- that connects, not to a role it is a member of, so each login gets
-- them: the local ones from create-local-roles.sql and the production
-- ones plan B's runbook creates, whenever this file runs after them.
-- Only the application logins (verify-35, V35-1): a login named
-- pfp_<role>_login that uses (not administers) a pfp_ role without a
-- login, and is not a superuser, CREATEROLE or BYPASSRLS login. On
-- Postgres 16 a CREATEROLE login that creates a role is granted it with
-- admin option; that login is the owner that runs migrations in
-- production, and a 30 s limit would cancel a long migration statement.
-- Idempotent; runs after the role files on every database server.
do $$
declare
  login record;
begin
  for login in
    select member.rolname
    from pg_roles member
    where member.rolcanlogin
      and member.rolname like 'pfp\_%\_login'
      and not (member.rolsuper or member.rolcreaterole or member.rolbypassrls)
      and exists (
        select 1
        from pg_auth_members grant_row
        join pg_roles request_role on request_role.oid = grant_row.roleid
        where grant_row.member = member.oid
          and not grant_row.admin_option
          and request_role.rolname like 'pfp\_%' and not request_role.rolcanlogin
      )
  loop
    execute format('alter role %I set statement_timeout = %L', login.rolname, '30s');
    execute format('alter role %I set idle_in_transaction_session_timeout = %L', login.rolname, '30s');
  end loop;
end
$$;
