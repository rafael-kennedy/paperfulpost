-- The custody hash chain. Rows are appended
-- only here; hash = SHA-256(prev_hash || RFC 8785 canonical JSON of the
-- row), hex, with 64 zeros as the first row's prev_hash. Receipts
-- and an offline verifier are to be built on the same canonical form.

-- RFC 8785 for the values custody bodies may hold: objects with ASCII keys
-- (so byte order equals the RFC's UTF-16 order), arrays, strings, booleans,
-- null and integers within 2^53 (so the number form equals ECMAScript's).
-- Postgres escapes JSON strings exactly as the RFC does.
create or replace function app_canonical_json(p_value jsonb) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_type text := jsonb_typeof(p_value);
  v_parts text[];
begin
  if v_type = 'object' then
    if exists (select 1 from jsonb_object_keys(p_value) k where k !~ '^[ -~]*$') then
      perform app_raise('ERR_CUSTODY_BODY_INVALID');
    end if;
    select coalesce(array_agg(to_jsonb(e.key)::text || ':' || app_canonical_json(e.value) order by e.key collate "C"), '{}')
      into v_parts from jsonb_each(p_value) e;
    return '{' || array_to_string(v_parts, ',') || '}';
  end if;
  if v_type = 'array' then
    select coalesce(array_agg(app_canonical_json(e.value) order by e.position), '{}')
      into v_parts from jsonb_array_elements(p_value) with ordinality as e(value, position);
    return '[' || array_to_string(v_parts, ',') || ']';
  end if;
  if v_type = 'number' and (p_value::text !~ '^-?(0|[1-9][0-9]{0,15})$' or abs(p_value::numeric) > 9007199254740991) then
    perform app_raise('ERR_CUSTODY_BODY_INVALID');
  end if;
  return p_value::text;
end
$$;

create or replace function app_custody_row_hash(p_row custody_events) returns text
language sql immutable set search_path = public, pg_temp as $$
  select encode(sha256(convert_to(p_row.prev_hash || app_canonical_json(jsonb_build_object(
    'account_id', p_row.account_id, 'actor', p_row.actor, 'body', p_row.body, 'chain', p_row.chain,
    'created_at', to_char(p_row.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'mode', p_row.mode, 'request_id', p_row.request_id, 'role', p_row.role, 'seq', p_row.seq, 'type', p_row.type
  )), 'UTF8')), 'hex')
$$;

-- Appends to a request's chain, for callers that checked their access to
-- the request themselves: custody_append below, and staff_* definer
-- functions, each behind its role check and its intake claim. Two appends
-- racing on one chain serialize on an advisory lock; (chain, seq) is
-- unique as the backstop. Returns the new seq.
create or replace function app_custody_append_request(p_request requests, p_type text, p_body jsonb) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_chain text := 'request:' || p_request.id;
  v_last custody_events;
  v_row custody_events;
begin
  if p_type !~ '^[a-z][a-z_.]{0,63}$' or jsonb_typeof(p_body) is distinct from 'object' then
    perform app_raise('ERR_CUSTODY_BODY_INVALID');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_chain, 0));
  select * into v_last from custody_events where chain = v_chain order by seq desc limit 1;
  v_row.id := gen_random_uuid();
  v_row.chain := v_chain;
  v_row.seq := coalesce(v_last.seq, 0) + 1;
  v_row.request_id := p_request.id;
  v_row.account_id := p_request.account_id;
  v_row.mode := p_request.mode;
  v_row.type := p_type;
  v_row.actor := coalesce('api_key:' || app_current_api_key_id(), 'account_user:' || app_current_account_user_id(),
    'staff:' || app_current_staff_id(),
    case when app_current_provider_request_id() is not null then
      case when current_setting('pfp.provider_close', true) = 'on' then 'system:close' else 'provider:lob' end end,
    case when app_current_deadline_request_id() is not null then 'system:deadlines' end);
  v_row.role := case when v_row.actor like 'staff:%' then nullif(current_setting('pfp.staff_role', true), '') end;
  v_row.body := p_body;
  v_row.prev_hash := coalesce(v_last.hash, repeat('0', 64));
  v_row.created_at := app_now();
  v_row.hash := app_custody_row_hash(v_row);
  insert into custody_events select v_row.*;
  return v_row.seq;
end
$$;

-- Appends to the request's chain as the current API key or dashboard
-- account user, for a request of its own account and mode; as the acting
-- staff member, for the one request of their claimed intake that
-- staff_request_bind bound (src/intake/intake-functions.sql); as Lob, for
-- the one mailed request a provider transaction bound
-- (src/mail/mail-functions.sql); or as the deadlines Worker, for the one
-- request it bound.
create or replace function custody_append(p_request_id text, p_type text, p_body jsonb) returns integer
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
  return app_custody_append_request(v_request, p_type, p_body);
end
$$;

-- The first seq whose prev_hash or hash does not verify, or whose seq
-- skips; null when the whole chain holds.
create or replace function app_custody_first_broken_seq(p_chain text) returns integer
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_row custody_events;
  v_prev text := repeat('0', 64);
  v_expected integer := 1;
begin
  for v_row in select * from custody_events where chain = p_chain order by seq loop
    if v_row.seq <> v_expected or v_row.prev_hash <> v_prev or v_row.hash <> app_custody_row_hash(v_row) then
      return v_row.seq;
    end if;
    v_prev := v_row.hash;
    v_expected := v_expected + 1;
  end loop;
  return null;
end
$$;

grant execute on function custody_append(text, text, jsonb) to pfp_app, pfp_provider, pfp_deadlines, pfp_staff;
