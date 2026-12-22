-- Receipts and addenda for traceability accounts. The database builds each
-- payload from the custody chain and records the vault's JWS of it; the
-- Worker in between only carries the payload to the vault and the JWS
-- back. Each payload holds every custody row it covers as hashed (see
-- app_custody_row_hash), so a verifier can recompute the chain offline.
-- Building and recording both hold the chain's advisory lock, so no entry
-- slips in between: the recorded final hash is the chain's head.

-- The request, for a caller that may act on it, as custody_append checks:
-- the current key or session's own account and mode, or the one request a
-- staff, provider or deadlines transaction bound.
create or replace function app_receipt_request(p_request_id text) returns requests
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  select * into v_request from requests
  where id = p_request_id and (
    (account_id = app_current_account_id() and mode = app_current_mode())
    or id = app_current_staff_request_id()
    or id = app_current_provider_request_id()
    or id = app_current_deadline_request_id());
  if v_request.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('request:' || v_request.id, 0));
  return v_request;
end
$$;

create or replace function app_receipt_traceable(p_request requests) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from accounts a where a.id = p_request.account_id and 'traceability' = any(a.features))
$$;

-- The chain's rows after seq p_after, each with every column its hash
-- covers, in the form the hash used.
create or replace function app_receipt_events(p_request_id text, p_after integer) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'seq', c.seq, 'chain', c.chain, 'request_id', c.request_id, 'account_id', c.account_id, 'mode', c.mode, 'type', c.type,
    'actor', c.actor, 'role', c.role, 'body', c.body,
    'created_at', to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'prev_hash', c.prev_hash, 'hash', c.hash) order by c.seq), '[]'::jsonb)
  from custody_events c where c.chain = 'request:' || p_request_id and c.seq > p_after
$$;

create or replace function app_receipt_chain_head(p_request_id text) returns custody_events
language sql stable security definer set search_path = public, pg_temp as $$
  select * from custody_events c where c.chain = 'request:' || p_request_id order by c.seq desc limit 1
$$;

-- Every scan of the request with its SHA-256: each derived scan an
-- intake split off for it, and the result scan.
create or replace function app_receipt_scans(p_request requests) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('file', s.file, 'sha256', s.sha256) order by s.file), '[]'::jsonb)
  from (
    select c.body->>'file_id' as file, c.body->>'sha256' as sha256 from custody_events c
    where c.chain = 'request:' || p_request.id and c.type = 'intake.split'
    union
    select f.id, f.sha256 from files f where f.id = p_request.result_scan_file_id
  ) s
  where s.file is not null
$$;

-- Whether one staff member did more than one of receiving, verifying and
-- attesting this request.
create or replace function app_receipt_one_person_several_roles(p_request_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from custody_events c
    where c.chain = 'request:' || p_request_id and c.actor like 'staff:%' and c.role in ('receiver', 'verifier', 'attester')
    group by c.actor having count(distinct c.role) > 1)
$$;

-- The receipt payload of a closed request of a traceability account that
-- has none yet (completed, and its paper filed for a hold, shredded or
-- released), and the mode whose key must sign it; no row otherwise.
create or replace function receipt_payload(p_request_id text) returns table (mode text, payload jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests := app_receipt_request(p_request_id);
  v_head custody_events;
begin
  if not app_receipt_traceable(v_request) or v_request.closed_at is null or exists (select 1 from receipts r where r.request_id = v_request.id) then
    return;
  end if;
  v_head := app_receipt_chain_head(v_request.id);
  mode := v_request.mode;
  payload := jsonb_build_object(
    'object', 'receipt', 'version', 1, 'request', v_request.id, 'livemode', v_request.mode = 'live', 'outcome', v_request.outcome,
    'issued', to_char(app_now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'one_person_several_roles', app_receipt_one_person_several_roles(v_request.id),
    'scans', app_receipt_scans(v_request), 'events', app_receipt_events(v_request.id, 0),
    'final_seq', v_head.seq, 'final_hash', v_head.hash);
  return next;
end
$$;

create or replace function app_receipt_require_head(p_request_id text, p_final_hash text, p_jws text) returns custody_events
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_head custody_events := app_receipt_chain_head(p_request_id);
begin
  if v_head.hash is distinct from p_final_hash then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  if p_jws !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  return v_head;
end
$$;

-- Records the vault's JWS of the payload receipt_payload built, in the
-- same transaction: its final hash must still be the chain's head.
create or replace function receipt_record(p_request_id text, p_jws text, p_final_hash text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests := app_receipt_request(p_request_id);
  v_head custody_events;
begin
  if not app_receipt_traceable(v_request) or v_request.closed_at is null then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  v_head := app_receipt_require_head(v_request.id, p_final_hash, p_jws);
  insert into receipts (request_id, account_id, mode, jws, final_hash, through_seq, created_at)
  values (v_request.id, v_request.account_id, v_request.mode, p_jws, v_head.hash, v_head.seq, app_now());
end
$$;

-- The next addendum's payload: the entries appended since the receipt or
-- the last addendum, naming the receipt's final hash and the hash they
-- continue from. No row when there is no receipt or nothing new.
create or replace function receipt_addendum_payload(p_request_id text) returns table (mode text, seq integer, payload jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests := app_receipt_request(p_request_id);
  v_receipt receipts;
  v_last receipt_addenda;
  v_head custody_events;
begin
  select * into v_receipt from receipts r where r.request_id = v_request.id;
  if v_receipt.request_id is null then
    return;
  end if;
  select * into v_last from receipt_addenda a where a.request_id = v_request.id order by a.seq desc limit 1;
  v_head := app_receipt_chain_head(v_request.id);
  if v_head.seq <= coalesce(v_last.through_seq, v_receipt.through_seq) then
    return;
  end if;
  mode := v_request.mode;
  seq := coalesce(v_last.seq, 0) + 1;
  payload := jsonb_build_object(
    'object', 'receipt_addendum', 'version', 1, 'request', v_request.id, 'livemode', v_request.mode = 'live', 'addendum', seq,
    'issued', to_char(app_now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'receipt_final_hash', v_receipt.final_hash, 'continues_from', coalesce(v_last.final_hash, v_receipt.final_hash),
    'events', app_receipt_events(v_request.id, coalesce(v_last.through_seq, v_receipt.through_seq)),
    'final_seq', v_head.seq, 'final_hash', v_head.hash);
  return next;
end
$$;

create or replace function receipt_addendum_record(p_request_id text, p_seq integer, p_jws text, p_final_hash text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests := app_receipt_request(p_request_id);
  v_head custody_events;
begin
  if not exists (select 1 from receipts r where r.request_id = v_request.id)
    or p_seq is distinct from (select coalesce(max(a.seq), 0) + 1 from receipt_addenda a where a.request_id = v_request.id) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  v_head := app_receipt_require_head(v_request.id, p_final_hash, p_jws);
  insert into receipt_addenda (request_id, seq, account_id, mode, jws, final_hash, through_seq, created_at)
  values (v_request.id, p_seq, v_request.account_id, v_request.mode, p_jws, v_head.hash, v_head.seq, app_now());
end
$$;

grant execute on function receipt_payload(text), receipt_record(text, text, text), receipt_addendum_payload(text),
  receipt_addendum_record(text, integer, text, text) to pfp_app;

-- The same for staff work on a bound request: the request closing at the
-- custodian's step, and custody entries after its receipt (a later
-- disposal, a release, a correction).
create or replace function staff_receipt_payload(p_request_id text) returns table (mode text, payload jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('custodian', 'verifier', 'attester', 'admin');
  return query select * from receipt_payload(p_request_id);
end
$$;

create or replace function staff_receipt_record(p_request_id text, p_jws text, p_final_hash text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('custodian', 'verifier', 'attester', 'admin');
  perform receipt_record(p_request_id, p_jws, p_final_hash);
end
$$;

create or replace function staff_receipt_addendum_payload(p_request_id text) returns table (mode text, seq integer, payload jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('custodian', 'verifier', 'attester', 'admin');
  return query select * from receipt_addendum_payload(p_request_id);
end
$$;

create or replace function staff_receipt_addendum_record(p_request_id text, p_seq integer, p_jws text, p_final_hash text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('custodian', 'verifier', 'attester', 'admin');
  perform receipt_addendum_record(p_request_id, p_seq, p_jws, p_final_hash);
end
$$;

grant execute on function staff_receipt_payload(text), staff_receipt_record(text, text, text), staff_receipt_addendum_payload(text),
  staff_receipt_addendum_record(text, integer, text, text) to pfp_staff;

-- The roles that write a request's event snapshot read the one bound
-- request's receipt (pfp_app reads its own, account-policies.sql).
grant select on receipts to pfp_staff, pfp_deadlines, pfp_provider;
create policy staff_request on receipts for select to pfp_staff using (request_id = app_current_staff_request_id());
create policy deadline_request on receipts for select to pfp_deadlines using (request_id = app_current_deadline_request_id());
create policy provider_request on receipts for select to pfp_provider using (request_id = app_current_provider_request_id());
