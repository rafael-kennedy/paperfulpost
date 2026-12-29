-- Helpers used by every policy and function. Identity comes only from a
-- credential's HMAC set per transaction: the API key's (pfp.api_key) or
-- the dashboard session token's (pfp.session, with pfp.session_mode
-- naming the mode the dashboard asked for). Never from a parameter or
-- from a setting that names an account. A transaction that sets both
-- credentials has no identity. Signer and PDF tokens never reach these
-- settings: they are arguments of signer_resolve and pdf_resolve only.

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

create or replace function app_live_mode_enabled() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.live_mode_enabled from platform_settings s where s.id = 1), false)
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
    and nullif(current_setting('pfp.session', true), '') is null
    and k.revoked_at is null
    and a.close_state is null
    and (k.mode = 'test' or app_live_mode_enabled())
$$;

-- The dashboard session whose token HMAC is this transaction's
-- pfp.session, or nothing: it must be unrevoked, before both its absolute
-- and idle expiry, past its second factor when the user has MFA on, of
-- an open account, and asked for a mode that exists (live only while
-- live mode is on).
create or replace function app_current_session_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id
  from account_sessions s
  join account_users u on u.id = s.user_id
  join accounts a on a.id = s.account_id
  where s.token_hmac = nullif(current_setting('pfp.session', true), '')
    and nullif(current_setting('pfp.api_key', true), '') is null
    and s.revoked_at is null
    and s.expires_at > app_now()
    and s.idle_expires_at > app_now()
    and (u.mfa_enabled_at is null or s.mfa_verified_at is not null)
    and a.close_state is null
    and (current_setting('pfp.session_mode', true) = 'test'
      or (current_setting('pfp.session_mode', true) = 'live' and app_live_mode_enabled()))
$$;

create or replace function app_current_account_user_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select s.user_id from account_sessions s where s.id = app_current_session_id()
$$;

create or replace function app_current_account_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select k.account_id from api_keys k where k.id = app_current_api_key_id()),
    (select s.account_id from account_sessions s where s.id = app_current_session_id()))
$$;

create or replace function app_current_mode() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select k.mode from api_keys k where k.id = app_current_api_key_id()),
    (select current_setting('pfp.session_mode', true) where app_current_session_id() is not null))
$$;

-- A dashboard request keeps its session alive: the idle expiry moves to
-- 12 hours from now, never past the absolute expiry. Nothing happens
-- without a usable session.
create or replace function session_touch() returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  update account_sessions set idle_expires_at = least(expires_at, app_now() + interval '12 hours')
  where id = app_current_session_id()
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

-- Whether the role outside the current definer call is a superuser: the
-- database owner arranging state in tests and the seed, which bypasses
-- RLS and, through this, the go-live and freeze triggers. Request roles
-- never are.
create or replace function app_caller_is_superuser() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from pg_roles r
    where r.rolname = coalesce(nullif(current_setting('role', true), 'none'), session_user) and r.rolsuper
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
-- API key, else the dashboard session's account user, else the acting
-- staff member, else the local admin role, else the production admin
-- command's role, else the system (a trigger or
-- a queue function). Rows hold IDs only. The admin test looks at the caller
-- outside this definer function: the SET ROLE target, else the login
-- (session_user), so pfp_admin_dev_login counts with or without SET ROLE.
-- Superusers are members of every role, so they are never the admin.
create or replace function app_audit(
  p_action text, p_subject_type text, p_subject_id text, p_account_id text, p_mode text, p_related jsonb
) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_key text := app_current_api_key_id();
  v_user text := app_current_account_user_id();
  v_staff text := app_current_staff_id();
  v_caller text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_kind text := 'system';
begin
  if v_key is not null then
    v_kind := 'api_key';
  elsif v_user is not null then
    v_kind := 'account_user';
  elsif v_staff is not null then
    v_kind := 'staff';
  elsif exists (
    select 1 from pg_roles r where r.rolname = v_caller and not r.rolsuper and pg_has_role(r.oid, 'pfp_admin_dev', 'member')
  ) then
    v_kind := 'admin_dev';
  elsif exists (
    select 1 from pg_roles r where r.rolname = v_caller and not r.rolsuper and pg_has_role(r.oid, 'pfp_admin', 'member')
  ) then
    v_kind := 'admin';
  end if;
  insert into audit_events (actor_kind, actor_id, account_id, mode, action, subject_type, subject_id, related_ids, at)
  values (v_kind, coalesce(v_key, v_user, v_staff), p_account_id, p_mode, p_action, p_subject_type, p_subject_id, coalesce(p_related, '{}'::jsonb), app_now());
end
$$;

-- The auth Worker's functions act for an account user it proved by
-- password, session token or emailed link, passed to them as HMACs rather
-- than set as pfp.session, so they name that user here. Granted to no
-- request role: only definer functions reach it.
create or replace function app_audit_account_user(
  p_user_id text, p_action text, p_subject_type text, p_subject_id text, p_account_id text, p_related jsonb
) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  insert into audit_events (actor_kind, actor_id, account_id, mode, action, subject_type, subject_id, related_ids, at)
  values ('account_user', p_user_id, p_account_id, null, p_action, p_subject_type, p_subject_id, coalesce(p_related, '{}'::jsonb), app_now())
$$;

grant execute on function app_now(), app_current_api_key_id(), app_current_account_id(), app_current_mode() to pfp_app;
grant execute on function app_current_session_id(), app_current_account_user_id(), session_touch() to pfp_app;
-- So key auth can tell a live key while live mode is off from a bad key.
grant execute on function app_live_mode_enabled() to pfp_app;
