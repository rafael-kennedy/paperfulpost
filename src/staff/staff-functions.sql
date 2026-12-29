-- Staff identity. pfp_staff has no table grant: the staff Worker reaches
-- rows only through staff_* definer functions, each of which calls
-- app_require_staff_role before anything else. The three exceptions run
-- at sign-in, before a role can be known, and each has its own narrower
-- rule (database-catalog.test.ts holds the list):
-- staff_bind_subject, staff_record_sign_in and staff_record_access_refused.
-- app_audit writes the acting staff member as actor kind staff; a refused
-- login has no staff row, so it is written as the system.

-- The acting staff member's ID, if they hold an unrevoked grant of any of
-- p_roles; otherwise ERR_STAFF_ROLE_REQUIRED, so a disabled or unbound
-- staff member is refused everything. An admin holds staff too, never the
-- other way round. A role name outside the two is a
-- programming error.
create or replace function app_require_staff_role(variadic p_roles text[]) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_current_staff_id();
  v_role text;
begin
  if cardinality(p_roles) = 0
    or exists (select 1 from unnest(p_roles) r where r not in ('staff', 'admin')) then
    perform app_raise('ERR_INTERNAL');
  end if;
  select r.role into v_role from unnest(p_roles) with ordinality as r(role, position)
  where v_staff is not null and exists (select 1 from staff_roles g where g.staff_id = v_staff and g.revoked_at is null
    and (g.role = r.role or (r.role = 'staff' and g.role = 'admin')))
  order by r.position limit 1;
  if v_role is null then
    perform app_raise('ERR_STAFF_ROLE_REQUIRED');
  end if;
  -- The role this check let the staff member act in, the first of those
  -- asked for that they hold: their custody entries record it.
  perform set_config('pfp.staff_role', v_role, true);
  return v_staff;
end
$$;

-- Binds this transaction's Access subject to the granted staff row with
-- this email, at its first sign-in. Only a row that is enabled and has
-- no subject yet is bound; a row bound to another subject stays bound to
-- it until an admin clears it. Answers 'already_bound' when the subject
-- already has a row (enabled or not), 'bound' or 'bound_admin' (the row
-- holds admin, which the Worker alerts on), or 'refused'.
create or replace function staff_bind_subject(p_email text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_subject text := nullif(current_setting('pfp.staff_subject', true), '');
  v_staff text;
  v_bound text;
begin
  if v_subject is null or not app_caller_has_role('pfp_staff') then
    return 'refused';
  end if;
  if exists (select 1 from staff s where s.access_subject = v_subject) then
    return 'already_bound';
  end if;
  select s.id, s.access_subject into v_staff, v_bound from staff s
  where s.email = lower(p_email) and s.disabled_at is null
  for update;
  if v_staff is null or v_bound is not null then
    return 'refused';
  end if;
  update staff set access_subject = v_subject where id = v_staff;
  perform app_audit('AUDIT_STAFF_SUBJECT_BOUND', 'staff', v_staff, null, null, '{}'::jsonb);
  if exists (select 1 from staff_roles g where g.staff_id = v_staff and g.role = 'admin' and g.revoked_at is null) then
    return 'bound_admin';
  end if;
  return 'bound';
end
$$;

-- The acting staff member's ID, email and unrevoked roles, for any bound
-- and enabled row whatever its roles; no row when there is none. A login
-- (its Access JWT's iat) newer than the last one recorded writes one
-- AUDIT_STAFF_SIGNED_IN, so a login's many requests write one event.
create or replace function staff_record_sign_in(p_iat bigint)
returns table (staff_id text, email text, roles text[])
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_current_staff_id();
begin
  if v_staff is null then
    return;
  end if;
  update staff s set last_sign_in_iat = p_iat
  where s.id = v_staff and (s.last_sign_in_iat is null or s.last_sign_in_iat < p_iat);
  if found then
    perform app_audit('AUDIT_STAFF_SIGNED_IN', 'staff', v_staff, null, null, jsonb_build_object('iat', p_iat));
  end if;
  return query
    select s.id, s.email, array(select g.role from staff_roles g where g.staff_id = s.id and g.revoked_at is null order by g.role)
    from staff s where s.id = v_staff;
end
$$;

-- A verified Access login with no usable staff row: the refusal, naming
-- the Access subject and nothing else.
create or replace function staff_record_access_refused() returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_subject text := nullif(current_setting('pfp.staff_subject', true), '');
begin
  if v_subject is null or not app_caller_has_role('pfp_staff') then
    return;
  end if;
  perform app_audit('AUDIT_STAFF_ACCESS_REFUSED', 'access_subject', v_subject, null, null, '{}'::jsonb);
end
$$;

grant execute on function staff_bind_subject(text), staff_record_sign_in(bigint), staff_record_access_refused() to pfp_staff;
