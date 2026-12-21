-- Helpers used by every policy and function. Identity comes only from the
-- API key HMAC set per transaction (pfp.api_key), never from a parameter or
-- from a setting that names an account or mode. Signer and PDF
-- tokens never reach this setting: they are arguments of signer_resolve and
-- pdf_resolve only.

create or replace function app_raise(p_code text) returns void
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  raise exception using message = p_code, errcode = 'P0001';
end
$$;

create or replace function app_now() returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when coalesce((select clock_override_allowed from platform_settings where id = 1), false)
      and nullif(current_setting('pfp.now', true), '') is not null
    then current_setting('pfp.now', true)::timestamptz
    else now()
  end
$$;

-- The unrevoked key of an open account (not closing or closed) whose HMAC is this transaction's
-- pfp.api_key, or nothing. Live keys resolve to nothing while
-- live mode is off.
create or replace function app_current_api_key_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select k.id
  from api_keys k
  join accounts a on a.id = k.account_id
  where k.key_hmac = nullif(current_setting('pfp.api_key', true), '')
    and k.revoked_at is null
    and a.close_state is null
    and (k.mode = 'test' or coalesce((select s.live_mode_enabled from platform_settings s where s.id = 1), false))
$$;

create or replace function app_current_account_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select k.account_id from api_keys k where k.id = app_current_api_key_id()
$$;

create or replace function app_current_mode() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select k.mode from api_keys k where k.id = app_current_api_key_id()
$$;

-- Whether the role outside the current definer call (the SET ROLE
-- target, else the login) holds p_role. Superusers are members of every
-- role, so they never count: the owner arranging state in tests and the
-- seed is not a request role. A definer function granted to several roles
-- uses this to hold a request role to its own identity.
create or replace function app_caller_has_role(p_role text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from pg_roles r
    where r.rolname = coalesce(nullif(current_setting('role', true), 'none'), session_user)
      and not r.rolsuper and pg_has_role(r.oid, p_role, 'member')
  )
$$;

-- The staff member acting in this transaction: the enabled staff row
-- bound to pfp.staff_subject, the Access subject the staff Worker sets
-- after verifying the Access JWT (src/staff/verify-access-jwt.ts). The
-- setting is an asserted ID, not a credential, so it counts only in a
-- transaction of the staff role.
create or replace function app_current_staff_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id from staff s
  where s.access_subject = nullif(current_setting('pfp.staff_subject', true), '')
    and s.disabled_at is null
    and app_caller_has_role('pfp_staff')
$$;

-- One audit call. The actor is derived, never passed: the current
-- API key, else the local admin role, else the system (a trigger or a
-- queue function). Rows hold IDs only. The admin test looks at the caller
-- outside this definer function: the SET ROLE target, else the login
-- (session_user), so pfp_admin_dev_login counts with or without SET ROLE.
-- Superusers are members of every role, so they are never the admin.
create or replace function app_audit(
  p_action text, p_subject_type text, p_subject_id text, p_account_id text, p_mode text, p_related jsonb
) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_key text := app_current_api_key_id();
  v_caller text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_kind text := 'system';
begin
  if v_key is not null then
    v_kind := 'api_key';
  elsif exists (
    select 1 from pg_roles r where r.rolname = v_caller and not r.rolsuper and pg_has_role(r.oid, 'pfp_admin_dev', 'member')
  ) then
    v_kind := 'admin_dev';
  end if;
  insert into audit_events (actor_kind, actor_id, account_id, mode, action, subject_type, subject_id, related_ids, at)
  values (v_kind, v_key, p_account_id, p_mode, p_action, p_subject_type, p_subject_id, coalesce(p_related, '{}'::jsonb), app_now());
end
$$;

grant execute on function app_now(), app_current_api_key_id(), app_current_account_id(), app_current_mode() to pfp_app;
