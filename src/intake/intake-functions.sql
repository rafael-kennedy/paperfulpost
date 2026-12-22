-- The dev intake: what pfp_intake_dev,
-- the intake-dev Worker's role, may do. The role exists in every database
-- but has a login only in create-local-roles.sql, and no deployed config
-- names it. It works on test-mode requests only.
--
-- Identity. An intake has no account until a page matches. The Worker sets
-- pfp.intake_id to the intake it works on; the helpers below honor it only
-- for a caller that is the intake role (the SET ROLE target, else the login,
-- as app_audit decides the admin). The intake reaches a request only once
-- intake_match or intake_match_hint has fixed it by a decoded page code or a
-- typed hint, and then reaches that one request's rows through the policies
-- at the end, so the shared transition (transitionSignatureRequest) runs for
-- it as it does for an API key. Only while the intake is open: a completed,
-- missing-page or discarded intake reaches no request row and appends no
-- custody entry. Its own state and result file stay readable through
-- intake_read and intake_result.

create or replace function app_intake_caller() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from pg_roles r
    where r.rolname = coalesce(nullif(current_setting('role', true), 'none'), session_user)
      and not r.rolsuper and pg_has_role(r.oid, 'pfp_intake_dev', 'member'))
$$;

create or replace function app_current_intake_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select i.id from intakes i
  where app_intake_caller() and i.id = nullif(current_setting('pfp.intake_id', true), '') and i.mode = 'test'
$$;

create or replace function app_current_intake_request_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select i.request_id from intakes i where i.id = app_current_intake_id()
$$;

-- The request the current intake matched, while the intake is open: what
-- every policy below and custody_append use.
create or replace function app_current_open_intake_request_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select i.request_id from intakes i where i.id = app_current_intake_id() and i.state = 'open'
$$;

create or replace function app_current_intake_account_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.account_id from requests r where r.id = app_current_open_intake_request_id() and r.mode = 'test'
$$;

-- An intake's matched pages in the request's page order: what intake_read
-- answers, and what intake_complete compares the caller's copy with.
create or replace function app_intake_pages(p_intake_id text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('scan_page', p.scan_page, 'page', p.page, 'match_method', p.match_method) order by p.page, p.scan_page), '[]'::jsonb)
  from intake_pages p where p.intake_id = p_intake_id
$$;

-- A request a return can still arrive for (the links' lifetime rule): the
-- intake refuses canceled, completed, expired and data-deleted ones.
create or replace function app_request_accepts_return(p_request requests) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_request.mode = 'test' and p_request.data_deleted_at is null
    and (p_request.status in ('awaiting_signer', 'requires_action')
      or (p_request.status = 'processing' and p_request.status_detail = 'received'))
$$;

create or replace function app_intake_for_update() returns intakes
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  select * into v_intake from intakes where id = app_current_intake_id() for update;
  if v_intake.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if v_intake.state <> 'open' then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  return v_intake;
end
$$;

-- Step 1, Upload: the sealed files are already stored under keys that
-- name this intake.
create or replace function intake_open(p_id text, p_data_key_wrapped text, p_key_version integer, p_sources jsonb, p_scan_page_count integer)
returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources) not between 1 and 50
     or exists (select 1 from jsonb_array_elements(p_sources) s where not (s->>'object_key') like 'intake/' || p_id || '/%') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  insert into intakes (id, mode, state, data_key_wrapped, key_version, sources, scan_page_count, created_at)
  values (p_id, 'test', 'open', p_data_key_wrapped, p_key_version, p_sources, p_scan_page_count, app_now());
end
$$;

-- The current intake as the Worker needs it: its files, the request it
-- matched, its matched pages in the request's page order, and how many of
-- the request's pages no page of it matched.
create or replace function intake_read()
returns table (
  intake_id text, state text, request_id text, data_key_wrapped text, key_version integer, sources jsonb, scan_page_count integer,
  pages jsonb, missing_pages integer
)
language sql stable security definer set search_path = public, pg_temp as $$
  select i.id, i.state, i.request_id, i.data_key_wrapped, i.key_version, i.sources, i.scan_page_count,
    app_intake_pages(i.id),
    (select count(*)::integer from page_codes c join requests r on r.id = c.request_id and r.account_id = c.account_id and r.mode = c.mode
      where c.request_id = i.request_id
        and not exists (select 1 from intake_pages p where p.intake_id = i.id and p.request_id = c.request_id and p.page = c.page))
  from intakes i where i.id = app_current_intake_id()
$$;

-- Records one matched scan page and appends its custody entry. When the
-- intake already belongs to another request, nothing is written and the
-- page's request is returned with recorded false, so the Worker can refuse
-- the whole intake.
create or replace function app_intake_record_page(
  p_intake intakes, p_scan_page integer, p_found page_codes, p_crop_sha256 text
) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_method text := case when p_crop_sha256 is null then 'manual_code' else 'qr' end;
begin
  if p_intake.request_id is not null and p_intake.request_id <> p_found.request_id then
    return false;
  end if;
  insert into intake_pages (intake_id, scan_page, request_id, page, match_method, crop_sha256, created_at)
  values (p_intake.id, p_scan_page, p_found.request_id, p_found.page, v_method, p_crop_sha256, app_now())
  on conflict (intake_id, scan_page) do update
    set request_id = excluded.request_id, page = excluded.page, match_method = excluded.match_method, crop_sha256 = excluded.crop_sha256;
  update intakes set request_id = p_found.request_id where id = p_intake.id and intakes.request_id is null;
  perform custody_append(p_found.request_id, 'intake.page_matched', jsonb_build_object(
    'intake_id', p_intake.id, 'scan_page', p_scan_page, 'page', p_found.page, 'match_method', v_method));
  return true;
end
$$;

-- Step 2, Match: a page code the Worker decoded from the crop itself,
-- HMACed with the page code pepper. The code's request must be the same
-- account and mode as the code row, in test mode, and
-- able to take a return. No row: the page matched nothing.
create or replace function intake_match(p_scan_page integer, p_code_hmac text, p_crop_sha256 text)
returns table (matched_request_id text, matched_page integer, recorded boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes := app_intake_for_update();
  v_found page_codes;
begin
  if p_scan_page not between 1 and v_intake.scan_page_count or p_crop_sha256 is null then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  select c.* into v_found from page_codes c join requests r on r.id = c.request_id and r.account_id = c.account_id and r.mode = c.mode
  where c.code_hmac = p_code_hmac and c.mode = 'test' and app_request_accepts_return(r);
  if v_found.request_id is null then
    return;
  end if;
  matched_request_id := v_found.request_id;
  matched_page := v_found.page;
  recorded := app_intake_record_page(v_intake, p_scan_page, v_found, p_crop_sha256);
  return next;
end
$$;

-- Step 3, Typed hint: only within the request this intake already
-- matched by a decoded page, or else the sr_ ID typed with the hint. The
-- Worker sends the hint's HMAC for every page number a request can have;
-- a hint that is not one of that request's codes matches nothing.
create or replace function intake_match_hint(p_scan_page integer, p_request_id text, p_hint_hmacs text[])
returns table (matched_request_id text, matched_page integer, recorded boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes := app_intake_for_update();
  v_request_id text := coalesce(v_intake.request_id, p_request_id);
  v_found page_codes;
begin
  if p_scan_page not between 1 and v_intake.scan_page_count then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  if v_request_id is null then
    perform app_raise('ERR_PARAMETER_MISSING');
  end if;
  if p_request_id is not null and p_request_id <> v_request_id then
    return;
  end if;
  select c.* into v_found from page_codes c join requests r on r.id = c.request_id and r.account_id = c.account_id and r.mode = c.mode
  where c.request_id = v_request_id and c.hint_hmac = any(p_hint_hmacs) and c.mode = 'test' and app_request_accepts_return(r)
  order by c.page limit 1;
  if v_found.request_id is null then
    return;
  end if;
  matched_request_id := v_found.request_id;
  matched_page := v_found.page;
  recorded := app_intake_record_page(v_intake, p_scan_page, v_found, null);
  return next;
end
$$;

-- Step 7, Complete: says which step the Worker takes through the
-- shared transition, with the intake locked. Refused unless the request
-- can still take a return; signed needs every page of the request matched
-- by this intake, else the request goes to requires_action / missing_page.
-- p_pages is the page set the Worker read and built the result file from
-- (intake_read's pages); if a match or hint changed it since, the call is
-- refused, so the step and the result always agree.
-- The intake stays open, so its policies still reach the request, until
-- intake_close closes it in the same transaction.
create or replace function intake_complete(p_outcome text, p_pages jsonb)
returns table (request_id text, status text, status_detail text, outcome text, intake_state text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes := app_intake_for_update();
  v_request requests;
  v_missing boolean;
begin
  if p_outcome not in ('signed', 'refused') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  if v_intake.request_id is null or p_pages is distinct from app_intake_pages(v_intake.id) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  select * into v_request from requests r where r.id = v_intake.request_id for update;
  if v_request.mode <> 'test' then
    perform app_raise('ERR_LIVE_MODE_UNAVAILABLE');
  end if;
  if v_request.data_deleted_at is not null then
    perform app_raise('ERR_REQUEST_DATA_DELETED');
  end if;
  if not app_request_accepts_return(v_request) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  v_missing := exists (
    select 1 from page_codes c where c.request_id = v_request.id and c.account_id = v_request.account_id and c.mode = v_request.mode
      and not exists (select 1 from intake_pages p where p.intake_id = v_intake.id and p.request_id = c.request_id and p.page = c.page));
  request_id := v_request.id;
  if p_outcome = 'signed' and v_missing then
    status := 'requires_action';
    status_detail := 'missing_page';
    outcome := null;
    intake_state := 'missing_page';
  else
    status := 'completed';
    status_detail := null;
    outcome := p_outcome;
    intake_state := 'completed';
  end if;
  return next;
end
$$;

-- Closes the intake once the shared transition has moved its request to
-- the step intake_complete chose: drops its key and returns its object
-- keys. A completed signed request must have its result file.
create or replace function intake_close(p_state text) returns table (object_key text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes := app_intake_for_update();
  v_request requests;
begin
  select * into v_request from requests r where r.id = v_intake.request_id and r.mode = 'test';
  if v_request.id is null or not (
    (p_state = 'completed' and v_request.status = 'completed' and (v_request.outcome = 'refused' or v_request.result_scan_file_id is not null))
    or (p_state = 'missing_page' and v_request.status = 'requires_action' and v_request.status_detail = 'missing_page')) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  update intakes set state = p_state, data_key_wrapped = null, closed_at = app_now() where id = v_intake.id;
  return query select s->>'object_key' from jsonb_array_elements(v_intake.sources) s;
end
$$;

-- Discards an open intake (a scan refused for matching two requests, or
-- one uploaded by mistake): drops its key and returns its object keys.
create or replace function intake_discard() returns table (object_key text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes := app_intake_for_update();
begin
  update intakes set state = 'discarded', data_key_wrapped = null, closed_at = app_now() where id = v_intake.id;
  return query select s->>'object_key' from jsonb_array_elements(v_intake.sources) s;
end
$$;

-- The result file of the current intake's request, for the dev page's
-- download link.
create or replace function intake_result()
returns table (file_id text, account_id text, object_key text, data_key_wrapped text, key_version integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select f.id, f.account_id, f.object_key, f.data_key_wrapped, f.key_version
  from requests r join files f on f.id = r.result_scan_file_id and f.account_id = r.account_id and f.mode = r.mode
  where r.id = app_current_intake_request_id() and r.mode = 'test' and f.deleted_at is null and f.data_key_wrapped is not null
$$;

-- The mail stand-in's letters, viewable only here: test-mode
-- requests whose letter is still stored, newest first.
create or replace function intake_letters(p_request_id text)
returns table (
  request_id text, account_id text, mail_tracking_id text, letter_object_key text, data_key_wrapped text, key_version integer, created_at timestamptz
)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.account_id, r.mail_tracking_id, r.letter_object_key, r.data_key_wrapped, r.key_version, r.created_at
  from requests r
  where r.mode = 'test' and r.letter_object_key is not null and r.data_deleted_at is null
    and (p_request_id is null or r.id = p_request_id)
  order by r.created_at desc limit 50
$$;

grant execute on function app_current_intake_id(), app_current_open_intake_request_id(), app_current_intake_account_id(), app_now() to pfp_intake_dev;
grant execute on function intake_open(text, text, integer, jsonb, integer), intake_read(), intake_match(integer, text, text),
  intake_match_hint(integer, text, text[]), intake_complete(text, jsonb), intake_close(text), intake_discard(), intake_result(), intake_letters(text),
  custody_append(text, text, jsonb) to pfp_intake_dev;

-- The one matched request's rows, for the shared transition, while its
-- intake is open: the request (never its link token HMACs), its fields,
-- tracking events, charges and events, the outbox rows of its events, and
-- its result file.
do $$
begin
  execute (
    select format('grant select (%s) on requests to pfp_intake_dev', string_agg(quote_ident(attname), ', ' order by attnum))
    from pg_attribute
    where attrelid = 'public.requests'::regclass and attnum > 0 and not attisdropped
      and attname not in ('signer_token_hmac', 'signer_link_hmac', 'pdf_token_hmac')
  );
end
$$;
grant update (status, status_detail, outcome, updated_at, received_at, completed_at, canceled_at, result_scan_file_id,
  signer_token_hmac, signer_link_hmac, pdf_token_hmac) on requests to pfp_intake_dev;
create policy intake_dev_request on requests to pfp_intake_dev
  using (id = app_current_open_intake_request_id() and mode = 'test')
  with check (id = app_current_open_intake_request_id() and mode = 'test');

grant select on signature_fields to pfp_intake_dev;
create policy intake_dev_request on signature_fields for select to pfp_intake_dev
  using (request_id = app_current_open_intake_request_id() and mode = 'test');

grant select on outbound_events to pfp_intake_dev;
create policy intake_dev_request on outbound_events for select to pfp_intake_dev
  using (request_id = app_current_open_intake_request_id() and mode = 'test');

grant select, update on request_charges to pfp_intake_dev;
create policy intake_dev_request on request_charges to pfp_intake_dev
  using (request_id = app_current_open_intake_request_id() and mode = 'test')
  with check (request_id = app_current_open_intake_request_id() and mode = 'test');

-- Not transaction_id: always its default (account-policies.sql).
grant select, insert (id, account_id, mode, type, object_id, request_id, snapshot_sealed, api_version, created_at) on events to pfp_intake_dev;
create policy intake_dev_request on events to pfp_intake_dev
  using (request_id = app_current_open_intake_request_id() and mode = 'test')
  with check (request_id = app_current_open_intake_request_id() and account_id = app_current_intake_account_id() and mode = 'test');

grant insert on event_outbox to pfp_intake_dev;
create policy intake_dev_request on event_outbox for insert to pfp_intake_dev
  with check (account_id = app_current_intake_account_id() and mode = 'test'
    and event_id in (select e.id from events e where e.request_id = app_current_open_intake_request_id()));

grant select, insert on files to pfp_intake_dev;
create policy intake_dev_result_select on files for select to pfp_intake_dev
  using (mode = 'test' and id = (select r.result_scan_file_id from requests r where r.id = app_current_open_intake_request_id()));
create policy intake_dev_result_insert on files for insert to pfp_intake_dev
  with check (account_id = app_current_intake_account_id() and mode = 'test' and purpose = 'scan');
