-- Accounts are created by sign up (src/auth/auth-functions.sql), the seed
-- and the local dev admin command (pfp_admin_dev, never in a deployed
-- config); keys by those and by the dashboard (api_key_create, below).
-- Live keys come only from the dashboard, for an account past the go-live
-- gate (src/legal/legal-functions.sql); the dev admin command makes test
-- keys only.

create or replace function admin_create_account(p_id text, p_name text, p_index_key_wrapped text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  insert into accounts (id, name, index_key_wrapped, created_at) values (p_id, p_name, p_index_key_wrapped, app_now());
  return p_id;
end
$$;

create or replace function admin_create_api_key(
  p_account_id text, p_mode text, p_name text, p_key_hmac text, p_key_hint text
) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id text := 'key_' || replace(gen_random_uuid()::text, '-', '');
begin
  if p_mode <> 'test' then
    perform app_raise('ERR_LIVE_MODE_UNAVAILABLE');
  end if;
  if not exists (select 1 from accounts where id = p_account_id and closed_at is null) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  insert into api_keys (id, account_id, mode, name, key_hmac, key_hint, created_at)
  values (v_id, p_account_id, p_mode, p_name, p_key_hmac, p_key_hint, app_now());
  return v_id;
end
$$;

create or replace function admin_revoke_api_key(p_key_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update api_keys set revoked_at = app_now() where id = p_key_id and revoked_at is null;
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
end
$$;

-- Account settings, set only by
-- the seed and pnpm admin. The admin command parses each value first
-- (accounts-shared.ts); these functions and the table checks hold the same
-- rules again so no other writer can skip them.
create or replace function admin_add_embed_origin(p_account_id text, p_mode text, p_origin text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from accounts where id = p_account_id and closed_at is null) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('embed_origins:' || p_account_id || ':' || coalesce(p_mode, ''), 0));
  if (select count(*) from embed_origins where account_id = p_account_id and mode = p_mode) >= 10 then
    perform app_raise('ERR_EMBED_ORIGIN_LIMIT_REACHED');
  end if;
  begin
    insert into embed_origins (account_id, mode, origin, created_at) values (p_account_id, p_mode, p_origin, app_now())
    on conflict (account_id, mode, origin) do nothing;
  exception when check_violation or not_null_violation then
    perform app_raise('ERR_SETTING_INVALID');
  end;
end
$$;

create or replace function admin_remove_embed_origin(p_account_id text, p_mode text, p_origin text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  delete from embed_origins where account_id = p_account_id and mode = p_mode and origin = p_origin;
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
end
$$;

-- mailto: or https: only, with no spaces or controls; null clears it.
create or replace function admin_set_support_contact(p_account_id text, p_contact text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if p_contact is not null and (p_contact !~ '^(mailto:|https://)[^[:space:][:cntrl:]<>"]+$' or length(p_contact) > 320) then
    perform app_raise('ERR_SETTING_INVALID');
  end if;
  update accounts set support_contact = p_contact where id = p_account_id and closed_at is null;
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
end
$$;

-- Audit rows come from triggers, so no writer can skip them.
create or replace function app_audit_api_key_change() returns trigger
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    perform app_audit('AUDIT_API_KEY_CREATED', 'api_key', new.id, new.account_id, new.mode, '{}'::jsonb);
  elsif old.revoked_at is null and new.revoked_at is not null then
    perform app_audit('AUDIT_API_KEY_REVOKED', 'api_key', new.id, new.account_id, new.mode, '{}'::jsonb);
  end if;
  return new;
end
$$;

create trigger api_keys_audit after insert or update on api_keys
  for each row execute function app_audit_api_key_change();

create or replace function app_audit_embed_origin_change() returns trigger
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_row embed_origins := coalesce(new, old);
begin
  perform app_audit('AUDIT_ACCOUNT_SETTING_CHANGED', 'account', v_row.account_id, v_row.account_id, v_row.mode,
    jsonb_build_object('setting', 'embed_origins'));
  return null;
end
$$;

create trigger embed_origins_audit after insert or update or delete on embed_origins
  for each row execute function app_audit_embed_origin_change();

create or replace function app_audit_account_change() returns trigger
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if (old.name, old.website, old.use_case, old.support_contact, old.features, old.low_balance_cents, old.api_version)
     is distinct from (new.name, new.website, new.use_case, new.support_contact, new.features, new.low_balance_cents, new.api_version) then
    perform app_audit('AUDIT_ACCOUNT_SETTING_CHANGED', 'account', new.id, new.id, null, '{}'::jsonb);
  end if;
  return new;
end
$$;

create trigger accounts_audit after update on accounts
  for each row execute function app_audit_account_change();

grant execute on function admin_create_account(text, text, text), admin_create_api_key(text, text, text, text, text),
  admin_revoke_api_key(text), admin_add_embed_origin(text, text, text), admin_remove_embed_origin(text, text, text),
  admin_set_support_contact(text, text) to pfp_admin_dev;
-- The production admin command's role: the same settings, but not account
-- or key creation, which need the vault's KEK or the API key pepper
-- (production accounts come from sign up or the staff console).
grant execute on function admin_revoke_api_key(text), admin_add_embed_origin(text, text, text), admin_remove_embed_origin(text, text, text),
  admin_set_support_contact(text, text) to pfp_admin;

-- Keys from the dashboard, for the signed-in account user only: an API
-- key cannot make or revoke keys. The mode is the dashboard's. No key for
-- a frozen account; a live key also needs the go-live gate passed and the
-- password (or TOTP code) entered on this session within 10 minutes. The
-- session resolves in live mode only while live mode is on.
create or replace function api_key_create(p_name text, p_key_hmac text, p_key_hint text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id text := 'key_' || replace(gen_random_uuid()::text, '-', '');
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  if app_account_frozen(app_current_account_id()) then
    perform app_raise('ERR_ACCOUNT_FROZEN');
  end if;
  if app_current_mode() = 'live' then
    if not app_live_ready(app_current_account_id()) then
      perform app_raise('ERR_LIVE_NOT_READY');
    end if;
    perform require_step_up(interval '10 minutes');
  end if;
  insert into api_keys (id, account_id, mode, name, key_hmac, key_hint, created_at)
  values (v_id, app_current_account_id(), app_current_mode(), p_name, p_key_hmac, p_key_hint, app_now())
  on conflict (key_hmac) do nothing;
  -- Only a key approval link used before brings a key that exists, on any
  -- account, revoked or not (key-approval-routes.ts).
  if not found then
    perform app_raise('ERR_LINK_INVALID');
  end if;
  return v_id;
end
$$;

create or replace function api_key_revoke(p_key_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  update api_keys set revoked_at = app_now()
  where id = p_key_id and account_id = app_current_account_id() and mode = app_current_mode() and revoked_at is null;
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
end
$$;

grant execute on function api_key_create(text, text, text), api_key_revoke(text) to pfp_app;

-- The business profile the go-live checklist asks for, set by the
-- signed-in account user: the legal name, an https website, a support
-- contact (mailto: or https:, as admin_set_support_contact) and one line
-- on what the account sends. The dashboard parses each value first; this
-- holds the same rules for any other writer. Audited by accounts_audit.
create or replace function account_set_profile(p_name text, p_website text, p_support_contact text, p_use_case text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 200
    or coalesce(p_website, '') !~ '^https://[^[:space:][:cntrl:]<>"]+$' or length(p_website) > 2048
    or coalesce(p_support_contact, '') !~ '^(mailto:|https://)[^[:space:][:cntrl:]<>"]+$' or length(p_support_contact) > 320
    or length(trim(coalesce(p_use_case, ''))) not between 1 and 500 then
    perform app_raise('ERR_SETTING_INVALID');
  end if;
  update accounts set name = trim(p_name), website = p_website, support_contact = p_support_contact, use_case = trim(p_use_case)
  where id = app_current_account_id();
end
$$;

grant execute on function account_set_profile(text, text, text, text) to pfp_app;

-- The dashboard's own settings, for the signed-in account user only. The
-- embed origins are the session mode's and go through the admin command's
-- functions, so the cap and the table checks are the same for both.
create or replace function account_add_embed_origin(p_origin text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  perform admin_add_embed_origin(app_current_account_id(), app_current_mode(), p_origin);
end
$$;

create or replace function account_remove_embed_origin(p_origin text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  perform admin_remove_embed_origin(app_current_account_id(), app_current_mode(), p_origin);
end
$$;

-- The balance.low threshold, one for both modes; null turns the event off.
create or replace function account_set_low_balance(p_cents integer) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  if p_cents < 0 then
    perform app_raise('ERR_SETTING_INVALID');
  end if;
  update accounts set low_balance_cents = p_cents where id = app_current_account_id();
end
$$;

grant execute on function account_add_embed_origin(text), account_remove_embed_origin(text), account_set_low_balance(integer) to pfp_app;

-- Freezes: the one hold for live disputes and staff suspension. The
-- account is frozen while any account_freezes row is uncleared, so each
-- hold is independent. A frozen account cannot start a request, a charge,
-- a key or a top-up, in either mode; everything else, reads,
-- cancel, delete_data, endpoints, export and close, stays open so signer
-- erasure is still honored.
create or replace function app_account_frozen(p_account_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from account_freezes f where f.account_id = p_account_id and f.cleared_at is null)
$$;

-- Sets a hold. 'dispute' takes the Stripe dispute ID, one row per
-- dispute, and is called for live-mode disputes only; a repeat for the
-- same dispute changes nothing. 'staff_suspension' takes no dispute ID
-- and opens at most one row. Granted to no role: the Stripe webhook's
-- definer functions and the admin-only staff_suspend_account call it,
-- the latter with the literal 'staff_suspension', so no staff path can
-- set or clear a dispute hold. Returns whether a row was opened.
create or replace function account_freeze(p_account_id text, p_reason text, p_dispute_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from accounts where id = p_account_id) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if p_reason = 'dispute' and p_dispute_id is not null then
    insert into account_freezes (account_id, reason, dispute_id, set_at, set_by)
    values (p_account_id, 'dispute', p_dispute_id, app_now(), 'system')
    on conflict (dispute_id) do nothing
    returning id into v_id;
    if v_id is null and exists (select 1 from account_freezes where dispute_id = p_dispute_id and account_id <> p_account_id) then
      perform app_raise('ERR_INTERNAL');
    end if;
  elsif p_reason = 'staff_suspension' and p_dispute_id is null then
    insert into account_freezes (account_id, reason, dispute_id, set_at, set_by)
    values (p_account_id, 'staff_suspension', null, app_now(), coalesce('staff:' || app_current_staff_id(), 'system'))
    on conflict (account_id) where reason = 'staff_suspension' and cleared_at is null do nothing
    returning id into v_id;
  else
    perform app_raise('ERR_INTERNAL');
  end if;
  if v_id is not null then
    perform app_audit('AUDIT_ACCOUNT_FROZEN', 'account', p_account_id, p_account_id, null,
      jsonb_build_object('reason', p_reason, 'dispute_id', p_dispute_id));
  end if;
  return v_id is not null;
end
$$;

-- A lost dispute: its row gets lost_at and stays open for good; no
-- unfreeze clears it (the lost-dispute destroy path runs 30 days later). Opens
-- the row too if the dispute's created event never arrived. Granted to no
-- role, as account_freeze.
create or replace function account_freeze_mark_lost(p_account_id text, p_dispute_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform account_freeze(p_account_id, 'dispute', p_dispute_id);
  update account_freezes set lost_at = app_now()
  where dispute_id = p_dispute_id and account_id = p_account_id and lost_at is null and cleared_at is null;
  if found then
    perform app_audit('AUDIT_ACCOUNT_FREEZE_LOST', 'account', p_account_id, p_account_id, null,
      jsonb_build_object('dispute_id', p_dispute_id));
  end if;
end
$$;

-- Clears one hold: for 'dispute' only that dispute's row, and never a row
-- with lost_at (ERR_ACCOUNT_FROZEN: the hold stands); for
-- 'staff_suspension' the open suspension row. The account stays frozen
-- while any other row is open. Nothing to clear changes nothing. Granted
-- to no role, as account_freeze. Returns whether a row was cleared.
create or replace function account_unfreeze(p_account_id text, p_reason text, p_dispute_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_row account_freezes;
begin
  if p_reason = 'dispute' and p_dispute_id is not null then
    select * into v_row from account_freezes
    where dispute_id = p_dispute_id and account_id = p_account_id and cleared_at is null for update;
  elsif p_reason = 'staff_suspension' and p_dispute_id is null then
    select * into v_row from account_freezes
    where account_id = p_account_id and reason = 'staff_suspension' and cleared_at is null for update;
  else
    perform app_raise('ERR_INTERNAL');
  end if;
  if v_row.id is null then
    return false;
  end if;
  if v_row.lost_at is not null then
    perform app_raise('ERR_ACCOUNT_FROZEN');
  end if;
  update account_freezes set cleared_at = app_now() where id = v_row.id;
  perform app_audit('AUDIT_ACCOUNT_UNFROZEN', 'account', p_account_id, p_account_id, null,
    jsonb_build_object('reason', p_reason, 'dispute_id', p_dispute_id));
  return true;
end
$$;

-- Enforced at insert, for every request role and both modes, so the key
-- and session paths refuse alike. Updates are never blocked. The database
-- owner arranging state in tests and the seed passes, as it passes RLS.
create or replace function app_refuse_frozen_insert() returns trigger
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if app_account_frozen(new.account_id) and not app_caller_is_superuser() then
    perform app_raise('ERR_ACCOUNT_FROZEN');
  end if;
  return new;
end
$$;

create trigger requests_account_frozen before insert on requests
  for each row execute function app_refuse_frozen_insert();
create trigger top_ups_account_frozen before insert on top_ups
  for each row execute function app_refuse_frozen_insert();
