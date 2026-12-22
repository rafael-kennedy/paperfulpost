-- The go-live gate. An account may start new live spend or capability
-- only once it has accepted the current terms, DPA and AUP, filled in
-- its business profile and paid one live top-up. Enforced here, at
-- insert, for keys and sessions alike; updates are never blocked, so
-- revocation, cancel, delete_data, close and the provider, staff and
-- deadline transitions keep working for an account that is not ready.
-- The go-live steps themselves (acceptance, profile, top-up) and reads
-- stay open, so an account can become ready.

-- Every kind's latest version in effect (auth_current_documents) is
-- accepted, so a newer version asks again.
create or replace function app_legal_accepted(p_account_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select count(*) = 3 and bool_and(exists (
    select 1 from legal_acceptances x where x.account_id = p_account_id and x.document_id = d.id
  ))
  from auth_current_documents() d
$$;

create or replace function app_profile_complete(p_account_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from accounts a
    where a.id = p_account_id and trim(a.name) <> '' and a.website is not null
      and a.support_contact is not null and coalesce(trim(a.use_case), '') <> ''
  )
$$;

create or replace function app_live_top_up_paid(p_account_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from top_ups t where t.account_id = p_account_id and t.mode = 'live' and t.status = 'paid')
$$;

create or replace function app_live_ready(p_account_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app_legal_accepted(p_account_id) and app_profile_complete(p_account_id) and app_live_top_up_paid(p_account_id)
$$;

-- A new live request, key or webhook endpoint for an account that is not
-- ready. Every request role; the database owner arranging state in tests
-- and the seed passes, as it passes RLS.
create or replace function app_refuse_live_insert_not_ready() returns trigger
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if new.mode = 'live' and not app_caller_is_superuser() and not app_live_ready(new.account_id) then
    perform app_raise('ERR_LIVE_NOT_READY');
  end if;
  return new;
end
$$;

create trigger requests_live_ready before insert on requests
  for each row execute function app_refuse_live_insert_not_ready();
create trigger api_keys_live_ready before insert on api_keys
  for each row execute function app_refuse_live_insert_not_ready();
create trigger webhook_endpoints_live_ready before insert on webhook_endpoints
  for each row execute function app_refuse_live_insert_not_ready();

-- The dashboard's go-live checklist for the signed-in account: each item,
-- the hold, and whether live mode is switched on for the platform.
create or replace function account_go_live_status()
returns table (legal_accepted boolean, profile_complete boolean, live_top_up_paid boolean, frozen boolean, live_mode_enabled boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_account text := app_current_account_id();
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  return query select app_legal_accepted(v_account), app_profile_complete(v_account), app_live_top_up_paid(v_account),
    app_account_frozen(v_account), app_live_mode_enabled();
end
$$;

-- The versions in effect, each with whether the signed-in account
-- accepted it.
create or replace function legal_current_documents()
returns table (id text, kind text, version text, url text, effective_at timestamptz, accepted boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  return query
  select d.id, d.kind, d.version, d.url, d.effective_at,
    exists (select 1 from legal_acceptances x where x.account_id = app_current_account_id() and x.document_id = d.id)
  from auth_current_documents() c join legal_documents d on d.id = c.id
  order by d.kind;
end
$$;

-- The signed-in account user accepts documents by ID. Only versions in
-- effect now may be accepted (ERR_NOT_FOUND otherwise); accepting one
-- twice changes nothing. Allowed while frozen or not ready: it is a
-- go-live step. Each new acceptance is audited.
create or replace function legal_accept(p_document_ids text[]) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_account text := app_current_account_id();
  v_document text;
begin
  if app_current_session_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  if coalesce(array_length(p_document_ids, 1), 0) = 0
    or exists (select 1 from unnest(p_document_ids) i where i not in (select c.id from auth_current_documents() c)) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  for v_document in
    insert into legal_acceptances (account_id, user_id, document_id, accepted_at)
    select distinct v_account, app_current_account_user_id(), i, app_now() from unnest(p_document_ids) i
    on conflict (account_id, document_id) do nothing
    returning document_id
  loop
    perform app_audit('AUDIT_LEGAL_ACCEPTED', 'legal_document', v_document, v_account, null, '{}'::jsonb);
  end loop;
end
$$;

grant execute on function account_go_live_status(), legal_current_documents(), legal_accept(text[]) to pfp_app;
