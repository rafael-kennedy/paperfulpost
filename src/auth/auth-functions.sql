-- The auth Worker's functions. pfp_auth has no table grant: it reaches
-- account users, sessions and email tokens only through these. The Worker
-- checks passwords (PBKDF2 with a pepper only it holds) and the vault
-- checks TOTP codes; these functions trust those checks, so only the auth
-- Worker holds the pfp_auth login. Session and email tokens arrive as
-- HMACs, never as the tokens themselves.

-- A usable session: unrevoked, before both expiries, of an open account.
-- A row of nulls when there is none.
create or replace function auth_session_row(p_token_hmac text) returns account_sessions
language sql stable security definer set search_path = public, pg_temp as $$
  select s.* from account_sessions s join accounts a on a.id = s.account_id
  where s.token_hmac = p_token_hmac and s.revoked_at is null
    and s.expires_at > app_now() and s.idle_expires_at > app_now() and a.close_state is null
$$;

-- A session past its second factor, if the user has MFA on.
create or replace function auth_require_session(p_token_hmac text) returns account_sessions
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_session_row(p_token_hmac);
begin
  if v_session.id is null
    or (v_session.mfa_verified_at is null and exists (select 1 from account_users u where u.id = v_session.user_id and u.mfa_enabled_at is not null)) then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  return v_session;
end
$$;

create or replace function auth_require_step_up_of(p_session account_sessions, p_interval interval) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_session.step_up_at is null or p_session.step_up_at <= app_now() - p_interval then
    perform app_raise('ERR_STEP_UP_REQUIRED');
  end if;
end
$$;

-- For definer functions acting for a dashboard session (pfp.session, the
-- session token's HMAC, set per transaction): refuses unless the user
-- re-entered the password, or a TOTP code with MFA on, on this session
-- within p_interval. Callers: email and password change, MFA removal,
-- recovery codes here; live key creation, account close and the release
-- confirmation, each with 10 minutes.
create or replace function require_step_up(p_interval interval) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform auth_require_step_up_of(auth_require_session(nullif(current_setting('pfp.session', true), '')), p_interval);
end
$$;

-- Hourly per-user counters, kept in spend_counters under the user's
-- account (one user per account).
create or replace function auth_hour_start() returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select date_trunc('hour', app_now() at time zone 'UTC') at time zone 'UTC'
$$;

create or replace function auth_bump_counter(p_counter text, p_account_id text) returns integer
language sql volatile security definer set search_path = public, pg_temp as $$
  insert into spend_counters as c (counter, account_id, period_start, used) values (p_counter, p_account_id, auth_hour_start(), 1)
  on conflict (counter, account_id, period_start) do update set used = c.used + 1
  returning c.used
$$;

create or replace function auth_read_counter(p_counter text, p_account_id text) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select used from spend_counters where counter = p_counter and account_id = p_account_id and period_start = auth_hour_start()), 0)
$$;

create or replace function auth_insert_session(p_user_id text, p_token_hmac text, p_step_up boolean) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id text := 'ses_' || replace(gen_random_uuid()::text, '-', '');
  v_account text := (select account_id from account_users where id = p_user_id);
begin
  insert into account_sessions (id, user_id, account_id, token_hmac, created_at, expires_at, idle_expires_at, step_up_at)
  values (v_id, p_user_id, v_account, p_token_hmac, app_now(), app_now() + interval '7 days', app_now() + interval '12 hours',
          case when p_step_up then app_now() end);
  perform app_audit_account_user(p_user_id, 'AUDIT_SIGNED_IN', 'account_session', v_id, v_account, '{}'::jsonb);
  return v_id;
end
$$;

create or replace function auth_revoke_user_sessions(p_user_id text) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  update account_sessions set revoked_at = app_now() where user_id = p_user_id and revoked_at is null
$$;

-- The latest version in effect of each kind, terms, DPA and AUP. Sign up
-- is open only while all three exist.
create or replace function auth_current_documents() returns table (id text, kind text, url text)
language sql stable security definer set search_path = public, pg_temp as $$
  select distinct on (d.kind) d.id, d.kind, d.url from legal_documents d
  where d.effective_at <= app_now()
  order by d.kind, d.effective_at desc
$$;

-- True for a registered email (closed accounts included, until their user
-- row is deleted), with an audit row; the Worker then sends the account
-- exists notice instead of a sign up link, and answers the same.
create or replace function auth_note_sign_up(p_email text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_user account_users;
begin
  select * into v_user from account_users where email = lower(trim(p_email));
  if v_user.id is null then
    return false;
  end if;
  perform app_audit('AUDIT_SIGN_UP_EXISTING_EMAIL', 'account_user', v_user.id, v_user.account_id, null, '{}'::jsonb);
  return true;
end
$$;

-- One transaction: the account (its index key made by the vault), its
-- verified user, acceptance of the current terms, DPA and AUP together,
-- one test key and a signed-in session. The Worker opened the sealed
-- link, so the email is proved. A registered email refuses.
create or replace function auth_complete_sign_up(
  p_email text, p_password_hash text, p_account_id text, p_index_key_wrapped text, p_key_hmac text, p_key_hint text, p_token_hmac text
) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_email text := lower(trim(p_email));
  v_user text := 'usr_' || replace(gen_random_uuid()::text, '-', '');
  v_documents text[] := array(select id from auth_current_documents() order by kind);
begin
  if array_length(v_documents, 1) is distinct from 3 then
    perform app_raise('ERR_TERMS_UNAVAILABLE');
  end if;
  if exists (select 1 from account_users where email = v_email) then
    perform app_raise('ERR_LINK_INVALID');
  end if;
  insert into accounts (id, name, index_key_wrapped, created_at) values (p_account_id, '', p_index_key_wrapped, app_now());
  begin
    insert into account_users (id, account_id, email, email_verified_at, password_hash, created_at)
    values (v_user, p_account_id, v_email, app_now(), p_password_hash, app_now());
  exception when unique_violation then
    perform app_raise('ERR_LINK_INVALID');
  end;
  insert into legal_acceptances (account_id, user_id, document_id, accepted_at)
  select p_account_id, v_user, document_id, app_now() from unnest(v_documents) as document_id;
  insert into api_keys (id, account_id, mode, name, key_hmac, key_hint, created_at)
  values ('key_' || replace(gen_random_uuid()::text, '-', ''), p_account_id, 'test', 'Default test key', p_key_hmac, p_key_hint, app_now());
  perform app_audit_account_user(v_user, 'AUDIT_SIGN_UP_COMPLETED', 'account_user', v_user, p_account_id, jsonb_build_object('legal_documents', to_jsonb(v_documents)));
  perform auth_insert_session(v_user, p_token_hmac, true);
  return v_user;
end
$$;

-- The user behind an email, for an open account only, so a closing or
-- closed account cannot sign in and the answer matches an unknown email.
create or replace function auth_sign_in_record(p_email text)
returns table (user_id text, password_hash text, mfa_enabled boolean, password_failures integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select u.id, u.password_hash, u.mfa_enabled_at is not null, auth_read_counter('password_failure', u.account_id)
  from account_users u join accounts a on a.id = u.account_id
  where u.email = lower(trim(p_email)) and a.close_state is null
$$;

create or replace function auth_record_password_failure(p_user_id text) returns integer
language sql volatile security definer set search_path = public, pg_temp as $$
  select auth_bump_counter('password_failure', (select account_id from account_users where id = p_user_id))
$$;

-- After a correct password. Without MFA the password is the step-up;
-- with MFA the session waits for the second factor.
create or replace function auth_start_session(p_user_id text, p_token_hmac text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from account_users u join accounts a on a.id = u.account_id where u.id = p_user_id and a.close_state is null) then
    perform app_raise('ERR_SIGN_IN_FAILED');
  end if;
  return auth_insert_session(p_user_id, p_token_hmac, (select mfa_enabled_at is null from account_users where id = p_user_id));
end
$$;

-- What the Worker needs about a session and its user. A fully signed-in
-- session (past its second factor) has its idle expiry pushed out.
create or replace function auth_session_state(p_token_hmac text)
returns table (
  user_id text, account_id text, email text, mfa_enabled boolean, mfa_pending boolean, second_factor_done boolean,
  mfa_secret_sealed text, mfa_key_version integer, mfa_last_step bigint, password_hash text, password_failures integer,
  second_factor_failures integer, step_up_at timestamptz
)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_session_row(p_token_hmac);
  v_user account_users;
begin
  if v_session.id is null then
    return;
  end if;
  select * into v_user from account_users where id = v_session.user_id;
  if v_user.mfa_enabled_at is null or v_session.mfa_verified_at is not null then
    update account_sessions set idle_expires_at = least(expires_at, app_now() + interval '12 hours') where id = v_session.id;
  end if;
  return query select v_user.id, v_user.account_id, v_user.email, v_user.mfa_enabled_at is not null,
    v_user.mfa_enabled_at is null and v_user.mfa_secret_sealed is not null,
    v_user.mfa_enabled_at is null or v_session.mfa_verified_at is not null,
    v_user.mfa_secret_sealed, v_user.mfa_key_version, v_user.mfa_last_step, v_user.password_hash,
    auth_read_counter('password_failure', v_user.account_id), auth_read_counter('second_factor_failure', v_user.account_id),
    v_session.step_up_at;
end
$$;

-- A TOTP code (or recovery code) the vault or the Worker accepted: the
-- token rotates, and the session counts as stepped up. A step at or
-- before the last one accepted refuses, so two requests cannot spend one
-- code.
create or replace function auth_complete_second_factor(p_token_hmac text, p_new_token_hmac text, p_totp_step bigint) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_session_row(p_token_hmac);
begin
  if v_session.id is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  if p_totp_step is not null then
    update account_users set mfa_last_step = p_totp_step
    where id = v_session.user_id and mfa_secret_sealed is not null and (mfa_last_step is null or mfa_last_step < p_totp_step);
    if not found then
      perform app_raise('ERR_SECOND_FACTOR_INVALID');
    end if;
  end if;
  update account_sessions
  set token_hmac = p_new_token_hmac, mfa_verified_at = coalesce(mfa_verified_at, app_now()), step_up_at = app_now(), second_factor_failures = 0
  where id = v_session.id;
  -- A code on a session that already passed its second factor is a step-up.
  perform app_audit_account_user(v_session.user_id, case when v_session.mfa_verified_at is null then 'AUDIT_SECOND_FACTOR_PASSED' else 'AUDIT_STEP_UP' end,
    'account_session', v_session.id, v_session.account_id, '{}'::jsonb);
end
$$;

-- Each recovery code works once; false for an unknown or used one.
create or replace function auth_use_recovery_code(p_token_hmac text, p_code_hmac text, p_new_token_hmac text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_session_row(p_token_hmac);
begin
  if v_session.id is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  update account_users set recovery_code_hmacs = array_remove(recovery_code_hmacs, p_code_hmac)
  where id = v_session.user_id and mfa_enabled_at is not null and p_code_hmac = any(recovery_code_hmacs);
  if not found then
    return false;
  end if;
  perform app_audit_account_user(v_session.user_id, 'AUDIT_RECOVERY_CODE_USED', 'account_user', v_session.user_id, v_session.account_id, '{}'::jsonb);
  perform auth_complete_second_factor(p_token_hmac, p_new_token_hmac, null);
  return true;
end
$$;

-- A wrong code: the fifth on one session revokes it, and every failure
-- counts toward the user's hourly cap. Returns that hourly count.
create or replace function auth_record_second_factor_failure(p_token_hmac text) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_session_row(p_token_hmac);
begin
  if v_session.id is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  update account_sessions set second_factor_failures = second_factor_failures + 1,
    revoked_at = case when second_factor_failures + 1 >= 5 then app_now() end
  where id = v_session.id;
  perform app_audit_account_user(v_session.user_id, 'AUDIT_SECOND_FACTOR_FAILED', 'account_session', v_session.id, v_session.account_id, '{}'::jsonb);
  return auth_bump_counter('second_factor_failure', v_session.account_id);
end
$$;

-- A step-up by password, which counts only for a user without MFA (with
-- MFA on, the TOTP code is the step-up). The Worker checked the password.
create or replace function auth_record_step_up(p_token_hmac text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_require_session(p_token_hmac);
begin
  if exists (select 1 from account_users where id = v_session.user_id and mfa_enabled_at is not null) then
    perform app_raise('ERR_STEP_UP_REQUIRED');
  end if;
  update account_sessions set step_up_at = app_now() where id = v_session.id;
  perform app_audit_account_user(v_session.user_id, 'AUDIT_STEP_UP', 'account_session', v_session.id, v_session.account_id, '{}'::jsonb);
end
$$;

-- Sign out ends every session of the user, not only this one.
create or replace function auth_sign_out(p_token_hmac text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_session_row(p_token_hmac);
begin
  if v_session.id is null then
    return;
  end if;
  perform auth_revoke_user_sessions(v_session.user_id);
  perform app_audit_account_user(v_session.user_id, 'AUDIT_SIGNED_OUT', 'account_session', v_session.id, v_session.account_id, '{}'::jsonb);
end
$$;

-- A reset link for an open account's user, at most three an hour; false
-- otherwise, and the Worker answers the same either way.
create or replace function auth_request_password_reset(p_email text, p_token_hmac text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_user account_users;
begin
  select u.* into v_user from account_users u join accounts a on a.id = u.account_id
  where u.email = lower(trim(p_email)) and a.close_state is null;
  if v_user.id is null or auth_bump_counter('reset_email', v_user.account_id) > 3 then
    return false;
  end if;
  insert into auth_email_tokens (purpose, token_hmac, user_id, created_at, expires_at)
  values ('reset', p_token_hmac, v_user.id, app_now(), app_now() + interval '1 hour');
  return true;
end
$$;

create or replace function auth_consume_email_token(p_purpose text, p_token_hmac text) returns auth_email_tokens
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_token auth_email_tokens;
begin
  update auth_email_tokens set used_at = app_now()
  where token_hmac = p_token_hmac and purpose = p_purpose and used_at is null and expires_at > app_now()
  returning * into v_token;
  if v_token.id is null then
    perform app_raise('ERR_LINK_INVALID');
  end if;
  return v_token;
end
$$;

-- A completed reset works whatever the failure counters say, and ends
-- every session of the user.
create or replace function auth_complete_password_reset(p_token_hmac text, p_password_hash text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_token auth_email_tokens := auth_consume_email_token('reset', p_token_hmac);
  v_account text;
begin
  update account_users set password_hash = p_password_hash where id = v_token.user_id returning account_id into v_account;
  perform auth_revoke_user_sessions(v_token.user_id);
  perform app_audit_account_user(v_token.user_id, 'AUDIT_PASSWORD_RESET', 'account_user', v_token.user_id, v_account, '{}'::jsonb);
end
$$;

-- The Worker checked nothing here: the step-up within 10 minutes is the
-- proof. Every session of the user ends, this one included.
create or replace function auth_change_password(p_token_hmac text, p_password_hash text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_require_session(p_token_hmac);
  v_email text;
begin
  perform auth_require_step_up_of(v_session, interval '10 minutes');
  update account_users set password_hash = p_password_hash where id = v_session.user_id returning email into v_email;
  perform auth_revoke_user_sessions(v_session.user_id);
  perform app_audit_account_user(v_session.user_id, 'AUDIT_PASSWORD_CHANGED', 'account_user', v_session.user_id, v_session.account_id, '{}'::jsonb);
  return v_email;
end
$$;

-- The new address stays sealed in the token row until its link is used.
-- Returns the current address, which the Worker notifies.
create or replace function auth_start_email_change(p_token_hmac text, p_link_hmac text, p_pending_email_sealed text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_require_session(p_token_hmac);
begin
  perform auth_require_step_up_of(v_session, interval '10 minutes');
  insert into auth_email_tokens (purpose, token_hmac, user_id, pending_email_sealed, created_at, expires_at)
  values ('change_email', p_link_hmac, v_session.user_id, p_pending_email_sealed, app_now(), app_now() + interval '1 hour');
  perform app_audit_account_user(v_session.user_id, 'AUDIT_EMAIL_CHANGE_STARTED', 'account_user', v_session.user_id, v_session.account_id, '{}'::jsonb);
  return (select email from account_users where id = v_session.user_id);
end
$$;

create or replace function auth_read_email_change(p_link_hmac text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_sealed text := (select pending_email_sealed from auth_email_tokens
    where token_hmac = p_link_hmac and purpose = 'change_email' and used_at is null and expires_at > app_now());
begin
  if v_sealed is null then
    perform app_raise('ERR_LINK_INVALID');
  end if;
  return v_sealed;
end
$$;

-- The Worker opened the sealed address from auth_read_email_change.
-- Every session of the user ends.
create or replace function auth_confirm_email_change(p_link_hmac text, p_new_email text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_token auth_email_tokens := auth_consume_email_token('change_email', p_link_hmac);
  v_account text;
begin
  begin
    update account_users set email = lower(trim(p_new_email)), email_verified_at = app_now() where id = v_token.user_id returning account_id into v_account;
  exception when unique_violation then
    perform app_raise('ERR_LINK_INVALID');
  end;
  perform auth_revoke_user_sessions(v_token.user_id);
  perform app_audit_account_user(v_token.user_id, 'AUDIT_EMAIL_CHANGED', 'account_user', v_token.user_id, v_account, '{}'::jsonb);
end
$$;

-- MFA setup: the vault sealed a new secret; it is pending until a code
-- from it is confirmed.
create or replace function auth_begin_mfa(p_token_hmac text, p_secret_sealed text, p_key_version integer) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_require_session(p_token_hmac);
begin
  update account_users set mfa_secret_sealed = p_secret_sealed, mfa_key_version = p_key_version, mfa_last_step = null
  where id = v_session.user_id and mfa_enabled_at is null;
  if not found then
    perform app_raise('ERR_MFA_STATE_INVALID');
  end if;
end
$$;

create or replace function auth_confirm_mfa(p_token_hmac text, p_new_token_hmac text, p_totp_step bigint, p_recovery_code_hmacs text[]) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_require_session(p_token_hmac);
begin
  update account_users set mfa_enabled_at = app_now(), mfa_last_step = p_totp_step, recovery_code_hmacs = p_recovery_code_hmacs
  where id = v_session.user_id and mfa_enabled_at is null and mfa_secret_sealed is not null;
  if not found then
    perform app_raise('ERR_MFA_STATE_INVALID');
  end if;
  update account_sessions set token_hmac = p_new_token_hmac, mfa_verified_at = app_now(), step_up_at = app_now() where id = v_session.id;
  perform app_audit_account_user(v_session.user_id, 'AUDIT_MFA_ENABLED', 'account_user', v_session.user_id, v_session.account_id, '{}'::jsonb);
end
$$;

create or replace function auth_remove_mfa(p_token_hmac text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_require_session(p_token_hmac);
begin
  perform auth_require_step_up_of(v_session, interval '10 minutes');
  update account_users set mfa_enabled_at = null, mfa_secret_sealed = null, mfa_key_version = null, mfa_last_step = null, recovery_code_hmacs = '{}'
  where id = v_session.user_id and mfa_enabled_at is not null;
  if not found then
    perform app_raise('ERR_MFA_STATE_INVALID');
  end if;
  perform app_audit_account_user(v_session.user_id, 'AUDIT_MFA_REMOVED', 'account_user', v_session.user_id, v_session.account_id, '{}'::jsonb);
end
$$;

create or replace function auth_regenerate_recovery_codes(p_token_hmac text, p_recovery_code_hmacs text[]) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_session account_sessions := auth_require_session(p_token_hmac);
begin
  perform auth_require_step_up_of(v_session, interval '10 minutes');
  update account_users set recovery_code_hmacs = p_recovery_code_hmacs where id = v_session.user_id and mfa_enabled_at is not null;
  if not found then
    perform app_raise('ERR_MFA_STATE_INVALID');
  end if;
  perform app_audit_account_user(v_session.user_id, 'AUDIT_RECOVERY_CODES_REGENERATED', 'account_user', v_session.user_id, v_session.account_id, '{}'::jsonb);
end
$$;

grant execute on function auth_current_documents(), auth_note_sign_up(text), auth_complete_sign_up(text, text, text, text, text, text, text),
  auth_sign_in_record(text), auth_record_password_failure(text), auth_start_session(text, text), auth_session_state(text),
  auth_complete_second_factor(text, text, bigint), auth_use_recovery_code(text, text, text), auth_record_second_factor_failure(text),
  auth_record_step_up(text), auth_sign_out(text), auth_request_password_reset(text, text), auth_complete_password_reset(text, text),
  auth_change_password(text, text), auth_start_email_change(text, text, text), auth_read_email_change(text),
  auth_confirm_email_change(text, text), auth_begin_mfa(text, text, integer), auth_confirm_mfa(text, text, bigint, text[]),
  auth_remove_mfa(text), auth_regenerate_recovery_codes(text, text[]), spend_counter_take(text, text, text)
  to pfp_auth;
