-- Accounts are created by sign up (src/auth/auth-functions.sql), the seed
-- and the local dev admin command (pfp_admin_dev, never in a deployed
-- config); keys by those and by the dashboard (api_key_create, below).
-- Live keys cannot be created: live mode does not exist yet.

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
  if (old.support_contact, old.features, old.low_balance_cents, old.api_version)
     is distinct from (new.support_contact, new.features, new.low_balance_cents, new.api_version) then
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

-- Keys from the dashboard, for the signed-in account user only: an API
-- key cannot make or revoke keys. The mode is the dashboard's. Live keys
-- are refused until the go-live gate exists.
create or replace function api_key_create(p_name text, p_key_hmac text, p_key_hint text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id text := 'key_' || replace(gen_random_uuid()::text, '-', '');
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  if app_current_mode() <> 'test' then
    perform app_raise('ERR_LIVE_MODE_UNAVAILABLE');
  end if;
  insert into api_keys (id, account_id, mode, name, key_hmac, key_hint, created_at)
  values (v_id, app_current_account_id(), app_current_mode(), p_name, p_key_hmac, p_key_hint, app_now());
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
