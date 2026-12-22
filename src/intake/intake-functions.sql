-- The real intake, as pfp_staff through the staff Worker: pickups, opening
-- an envelope, matching its pages, the split into one derived scan per
-- request, and the claim that makes the envelope one staff member's task.
--
-- Task scope. An intake is worked by the one staff member it is assigned
-- to (assigned_to), who claimed it with the role for its next step
-- (app_intake_next_step); each staff member holds at most one open claim.
-- Every step function checks its role first, then the caller's claim
-- (app_intake_claimed, ERR_STAFF_CLAIM_REQUIRED), then the step. Staff see
-- a document only through staff_page_view, for a page of the intake they
-- hold, and the files Worker re-checks the same at fetch time
-- (files_resolve_staff_link).
--
-- An envelope has no account and no mode: it may hold pages of several
-- requests, accounts and modes. A test-mode code's page is logged on its
-- request's chain and marked for shredding, and does nothing else. The
-- shared transition (transitionSignatureRequest) runs for one request at a
-- time, bound by staff_request_bind inside the caller's claim; the
-- policies at the end scope its writes to that request.

-- Whether a staff member holds an unrevoked grant of the role.
create or replace function app_staff_has_role(p_staff_id text, p_role text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from staff_roles g where g.staff_id = p_staff_id and g.role = p_role and g.revoked_at is null)
$$;

-- A request a return can still arrive for (the links' lifetime rule):
-- canceled, completed, expired and data-deleted ones take none.
create or replace function app_request_accepts_return(p_request requests) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_request.data_deleted_at is null
    and (p_request.status in ('awaiting_signer', 'requires_action')
      or (p_request.status = 'processing' and p_request.status_detail = 'received'))
$$;

-- How many account and mode pairs the intake's scanned pages (test pages
-- aside) belong to. More than one stops the split for a verifier.
create or replace function app_intake_owner_count(p_intake_id text) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select count(distinct (r.account_id, r.mode))::integer
  from intake_pages p join requests r on r.id = p.request_id
  where p.intake_id = p_intake_id and not p.test_page
$$;

-- The intake's next step, derived from its own state and its requests':
-- scan (the receiver uploads and matches), split_review (pages of more
-- than one account or mode, for a verifier), check (a request it brought
-- is waiting on its checks), file (the paper is to be filed or shredded).
-- Null for a closed or unmatched intake, which no claim reaches.
create or replace function app_intake_next_step(p_intake_id text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when i.closed_at is not null or i.state = 'unmatched' then null
    when i.state = 'open' and i.scanned_at is not null and app_intake_owner_count(i.id) > 1 then 'split_review'
    when i.state = 'open' then 'scan'
    when exists (
      select 1 from intake_pages p join requests r on r.id = p.request_id
      where p.intake_id = i.id and p.derived_scan_file_id is not null and not p.duplicate
        and r.status = 'processing' and r.status_detail = 'received'
    ) then 'check'
    else 'file'
  end
  from intakes i where i.id = p_intake_id
$$;

create or replace function app_intake_role_for_step(p_step text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case p_step
    when 'scan' then 'receiver' when 'split_review' then 'verifier' when 'check' then 'verifier'
    when 'attest' then 'attester' when 'file' then 'custodian'
  end
$$;

-- The intake, locked, if the acting staff member holds an open claim on
-- it; ERR_STAFF_CLAIM_REQUIRED otherwise, for a missing intake too.
create or replace function app_intake_claimed(p_intake_id text) returns intakes
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  select * into v_intake from intakes where id = p_intake_id for update;
  if v_intake.id is null or v_intake.closed_at is not null or v_intake.assigned_to is distinct from app_current_staff_id() then
    perform app_raise('ERR_STAFF_CLAIM_REQUIRED');
  end if;
  return v_intake;
end
$$;

-- Refuses unless the claimed intake is at one of the steps and the caller
-- holds that step's role.
create or replace function app_intake_require_step(p_intake intakes, variadic p_steps text[]) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_step text := app_intake_next_step(p_intake.id);
begin
  if v_step is null or not v_step = any(p_steps) or not app_staff_has_role(p_intake.assigned_to, app_intake_role_for_step(v_step)) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  return v_step;
end
$$;

-- A custody entry on a chain of its own rather than a request's: the
-- pickups chain, so an envelope counted at a pickup and never opened shows
-- as a gap. Same hash rule as app_custody_append_request; no account or
-- mode.
create or replace function app_custody_append_global(p_chain text, p_type text, p_body jsonb) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_last custody_events;
  v_row custody_events;
  v_staff text := app_current_staff_id();
begin
  if v_staff is null or p_chain <> 'pickups' or p_type !~ '^[a-z][a-z_.]{0,63}$' or jsonb_typeof(p_body) is distinct from 'object' then
    perform app_raise('ERR_CUSTODY_BODY_INVALID');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_chain, 0));
  select * into v_last from custody_events where chain = p_chain order by seq desc limit 1;
  v_row.id := gen_random_uuid();
  v_row.chain := p_chain;
  v_row.seq := coalesce(v_last.seq, 0) + 1;
  v_row.type := p_type;
  v_row.actor := 'staff:' || v_staff;
  v_row.body := p_body;
  v_row.prev_hash := coalesce(v_last.hash, repeat('0', 64));
  v_row.created_at := app_now();
  v_row.hash := app_custody_row_hash(v_row);
  insert into custody_events select v_row.*;
  return v_row.seq;
end
$$;

-- The open intakes with a step, oldest first: ID, step and age only, no
-- document or signer data.
create or replace function staff_work_list()
returns table (intake_id text, step text, created_at timestamptz, held boolean, held_by_me boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('receiver', 'verifier', 'attester', 'custodian');
begin
  return query
    select i.id, app_intake_next_step(i.id), i.created_at, i.assigned_to is not null, i.assigned_to is not distinct from v_staff
    from intakes i
    where i.closed_at is null and i.state <> 'unmatched'
    order by i.created_at, i.id limit 200;
end
$$;

-- Claims an intake for its next step. Refused unless the caller holds
-- that step's role, nobody else holds the intake, and the caller holds no
-- other open claim. Claiming one's own is a no-op. Answers the step.
create or replace function staff_claim_intake(p_intake_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('receiver', 'verifier', 'attester', 'custodian');
  v_intake intakes;
  v_step text;
begin
  -- One claim at a time per staff member: two claims racing serialize here.
  perform 1 from staff s where s.id = v_staff for update;
  select * into v_intake from intakes where id = p_intake_id for update;
  if v_intake.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  v_step := app_intake_next_step(v_intake.id);
  if v_intake.assigned_to = v_staff then
    return v_step;
  end if;
  if v_step is null or v_intake.assigned_to is not null or not app_staff_has_role(v_staff, app_intake_role_for_step(v_step))
    or exists (select 1 from intakes o where o.assigned_to = v_staff) then
    perform app_raise('ERR_STAFF_CLAIM_REFUSED');
  end if;
  update intakes set assigned_to = v_staff, assigned_at = app_now() where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_INTAKE_CLAIMED', 'intake', v_intake.id, null, null, jsonb_build_object('step', v_step));
  return v_step;
end
$$;

-- Gives a claim back: the holder's own, or, for an admin, a stale one of
-- anyone's (audited with the holder).
create or replace function staff_release_intake(p_intake_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('receiver', 'verifier', 'attester', 'custodian', 'admin');
  v_intake intakes;
begin
  select * into v_intake from intakes where id = p_intake_id for update;
  if v_intake.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if v_intake.assigned_to is null then
    return;
  end if;
  if v_intake.assigned_to <> v_staff and not app_staff_has_role(v_staff, 'admin') then
    perform app_raise('ERR_STAFF_CLAIM_REQUIRED');
  end if;
  update intakes set assigned_to = null, assigned_at = null where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_INTAKE_RELEASED', 'intake', v_intake.id, null, null, jsonb_build_object('holder', v_intake.assigned_to));
end
$$;

-- Step 1, Pickup: the box and the envelope count, on the pickups chain.
create or replace function staff_pickup_log(p_id text, p_box text, p_envelope_count integer, p_picked_up_at timestamptz) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('receiver');
begin
  if p_id !~ '^pku_[A-Za-z0-9]{1,64}$' or p_picked_up_at > app_now() + interval '5 minutes' or p_picked_up_at < app_now() - interval '30 days' then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  insert into pickups (id, box, picked_up_at, envelope_count, staff_id, created_at)
  values (p_id, p_box, p_picked_up_at, p_envelope_count, v_staff, app_now());
  perform app_custody_append_global('pickups', 'pickup.logged', jsonb_build_object(
    'pickup_id', p_id, 'box', p_box, 'envelope_count', p_envelope_count,
    'picked_up_at', to_char(p_picked_up_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
  perform app_audit('AUDIT_STAFF_PICKUP_LOGGED', 'pickup', p_id, null, null, jsonb_build_object('envelope_count', p_envelope_count));
end
$$;

-- Step 2, Open and scan: one envelope of a pickup, its contents and its
-- envelope image already sealed and stored under keys that name this
-- intake. The receiver who opens it holds it, so they need no other open
-- claim. Both uploads' hashes go on the pickups chain.
create or replace function staff_intake_open(p_id text, p_pickup_id text, p_envelope jsonb, p_sources jsonb, p_hashes jsonb) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('receiver');
  v_pages integer;
begin
  perform 1 from staff s where s.id = v_staff for update;
  if exists (select 1 from intakes o where o.assigned_to = v_staff) then
    perform app_raise('ERR_STAFF_CLAIM_REFUSED');
  end if;
  if not exists (select 1 from pickups k where k.id = p_pickup_id) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if p_id !~ '^itk_[A-Za-z0-9]{1,64}$' or jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources) not between 1 and 50
     or exists (select 1 from jsonb_array_elements(p_sources) s where not (s->>'object_key') like 'intake/' || p_id || '/%')
     or (p_envelope->>'object_key') is distinct from 'intake/' || p_id || '/envelope' then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  select sum((s->>'pages')::integer) into v_pages from jsonb_array_elements(p_sources) s;
  insert into intakes (
    id, state, pickup_id, data_key_wrapped, key_version, sources, scan_page_count, envelope_object_key, postmark_date, postmark_text,
    postage_kind, return_address_sealed, received_by, assigned_to, assigned_at, created_at
  ) values (
    p_id, 'open', p_pickup_id, p_envelope->>'data_key_wrapped', (p_envelope->>'key_version')::integer, p_sources, v_pages,
    p_envelope->>'object_key', (p_envelope->>'postmark_date')::date, p_envelope->>'postmark_text', p_envelope->>'postage_kind',
    p_envelope->>'return_address_sealed', v_staff, v_staff, app_now(), app_now()
  );
  perform app_custody_append_global('pickups', 'intake.opened', jsonb_build_object('pickup_id', p_pickup_id, 'intake_id', p_id, 'sha256', p_hashes));
  perform app_audit('AUDIT_STAFF_INTAKE_OPENED', 'intake', p_id, null, null, jsonb_build_object('pickup_id', p_pickup_id));
end
$$;

-- The claimed intake as its holder works it: state, step, upload pages,
-- each uploaded file's page count, matched pages, and each request it
-- brought with how many of the request's pages this envelope lacks. No key
-- and no content.
create or replace function staff_intake_read(p_intake_id text)
returns table (
  intake_id text, state text, step text, scan_page_count integer, scanned boolean, upload_kept boolean, envelope boolean, source_pages integer[],
  pages jsonb, requests jsonb
)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('receiver', 'verifier', 'attester', 'custodian');
  v_intake := app_intake_claimed(p_intake_id);
  return query
    select v_intake.id, v_intake.state, app_intake_next_step(v_intake.id), v_intake.scan_page_count, v_intake.scanned_at is not null,
      v_intake.sources <> '[]'::jsonb, v_intake.envelope_object_key is not null,
      array(select (s->>'pages')::integer from jsonb_array_elements(v_intake.sources) with ordinality as e(s, n) order by n),
      (select coalesce(jsonb_agg(jsonb_build_object(
          'scan_page', p.scan_page, 'request_id', p.request_id, 'page', p.page, 'match_method', p.match_method,
          'test_page', p.test_page, 'duplicate', p.duplicate) order by p.scan_page), '[]'::jsonb)
        from intake_pages p where p.intake_id = v_intake.id),
      (select coalesce(jsonb_agg(jsonb_build_object(
          'request_id', r.id, 'status', r.status, 'status_detail', r.status_detail, 'derived_scan', d.file_id,
          'missing_pages', (select count(*) from page_codes c
            where c.request_id = r.id and c.account_id = r.account_id and c.mode = r.mode
              and not exists (select 1 from intake_pages q where q.intake_id = v_intake.id and q.request_id = r.id and q.page = c.page and not q.test_page)))
          order by r.id), '[]'::jsonb)
        from requests r
        cross join lateral (select max(p.derived_scan_file_id) as file_id from intake_pages p where p.intake_id = v_intake.id and p.request_id = r.id) d
        where r.id in (select p.request_id from intake_pages p where p.intake_id = v_intake.id and not p.test_page));
end
$$;

-- Records one scan page found for a code row, with its custody entry. A
-- test-mode code: test_page, logged and due for shredding, nothing else. A
-- page an earlier envelope already brought (and its request is not
-- waiting on a correction): a duplicate, kept as a scan, its paper
-- shredded within 14 days. A request that can take no return and has no
-- earlier copy of the page: nothing recorded.
create or replace function app_intake_record_page(p_intake intakes, p_scan_page integer, p_found page_codes, p_crop_sha256 text)
returns table (matched_request_id text, matched_page integer, kind text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
  v_method text := case when p_crop_sha256 is null then 'manual_code' else 'qr' end;
  v_kind text := 'matched';
begin
  select * into v_request from requests r where r.id = p_found.request_id and r.account_id = p_found.account_id and r.mode = p_found.mode;
  if v_request.id is null or v_request.data_deleted_at is not null then
    return;
  end if;
  if v_request.mode = 'test' then
    v_kind := 'test_page';
  elsif v_request.status <> 'requires_action' and exists (
    select 1 from intake_pages q where q.request_id = v_request.id and q.page = p_found.page and q.intake_id <> p_intake.id
      and q.derived_scan_file_id is not null and not q.duplicate) then
    v_kind := 'duplicate';
  elsif not app_request_accepts_return(v_request) then
    return;
  end if;
  insert into intake_pages (intake_id, scan_page, request_id, page, match_method, crop_sha256, duplicate, test_page, shred_due, created_at)
  values (p_intake.id, p_scan_page, v_request.id, p_found.page, v_method, p_crop_sha256, v_kind = 'duplicate', v_kind = 'test_page',
    case v_kind when 'test_page' then app_now() when 'duplicate' then app_now() + interval '14 days' end, app_now())
  on conflict (intake_id, scan_page) do update
    set request_id = excluded.request_id, page = excluded.page, match_method = excluded.match_method, crop_sha256 = excluded.crop_sha256,
      duplicate = excluded.duplicate, test_page = excluded.test_page, shred_due = excluded.shred_due;
  perform app_custody_append_request(v_request, case v_kind when 'test_page' then 'test_page.received' when 'duplicate' then 'duplicate_page' else 'intake.page_matched' end,
    jsonb_build_object('intake_id', p_intake.id, 'scan_page', p_scan_page, 'page', p_found.page, 'match_method', v_method));
  matched_request_id := v_request.id;
  matched_page := p_found.page;
  kind := v_kind;
  return next;
end
$$;

-- The intake at its scan step, locked and held by the caller.
create or replace function app_intake_scanning(p_intake_id text) returns intakes
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes := app_intake_claimed(p_intake_id);
begin
  perform app_intake_require_step(v_intake, 'scan');
  if v_intake.scanned_at is not null then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  return v_intake;
end
$$;

-- Step 3, Match: a page code the Worker decoded from the crop itself,
-- HMACed with the page code pepper, and the mode its QR text named. The
-- code row's request must be the same account and mode as the row.
create or replace function staff_intake_match(p_intake_id text, p_scan_page integer, p_code_hmac text, p_mode text, p_crop_sha256 text)
returns table (matched_request_id text, matched_page integer, kind text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_found page_codes;
begin
  perform app_require_staff_role('receiver');
  v_intake := app_intake_scanning(p_intake_id);
  if p_scan_page not between 1 and v_intake.scan_page_count or p_crop_sha256 is null or p_mode not in ('test', 'live') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  select c.* into v_found from page_codes c join requests r on r.id = c.request_id and r.account_id = c.account_id and r.mode = c.mode
  where c.code_hmac = p_code_hmac and c.mode = p_mode;
  if v_found.request_id is null then
    return;
  end if;
  return query select * from app_intake_record_page(v_intake, p_scan_page, v_found, p_crop_sha256);
end
$$;

-- Typed hint: within the sr_ ID typed with it, or the one request the
-- intake's pages already name. The Worker sends the hint's HMAC for every
-- page number a request can have; a hint that is not one of that
-- request's codes matches nothing.
create or replace function staff_intake_match_hint(p_intake_id text, p_scan_page integer, p_request_id text, p_hint_hmacs text[])
returns table (matched_request_id text, matched_page integer, kind text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_request_id text := p_request_id;
  v_found page_codes;
begin
  perform app_require_staff_role('receiver');
  v_intake := app_intake_scanning(p_intake_id);
  if p_scan_page not between 1 and v_intake.scan_page_count then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  if v_request_id is null then
    select min(p.request_id) into v_request_id from intake_pages p where p.intake_id = v_intake.id and not p.test_page
    having count(distinct p.request_id) = 1;
  end if;
  if v_request_id is null then
    perform app_raise('ERR_PARAMETER_MISSING');
  end if;
  select c.* into v_found from page_codes c join requests r on r.id = c.request_id and r.account_id = c.account_id and r.mode = c.mode
  where c.request_id = v_request_id and c.hint_hmac = any(p_hint_hmacs)
  order by c.page limit 1;
  if v_found.request_id is null then
    return;
  end if;
  return query select * from app_intake_record_page(v_intake, p_scan_page, v_found, null);
end
$$;

-- The receiver submits the scan. No page matched: the intake goes to the
-- unmatched list. Pages of more than one account or mode: it waits for a
-- verifier's split review. Otherwise the receiver's Worker splits it now.
-- Answers 'split', 'split_review' or 'unmatched'; the last two release
-- the claim.
create or replace function staff_intake_finish_scan(p_intake_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('receiver');
  v_intake := app_intake_scanning(p_intake_id);
  update intakes set scanned_at = app_now() where id = v_intake.id;
  if not exists (select 1 from intake_pages p where p.intake_id = v_intake.id) then
    update intakes set state = 'unmatched', assigned_to = null, assigned_at = null where id = v_intake.id;
    perform app_audit('AUDIT_STAFF_INTAKE_UNMATCHED', 'intake', v_intake.id, null, null, '{}'::jsonb);
    return 'unmatched';
  end if;
  if app_intake_owner_count(v_intake.id) > 1 then
    update intakes set assigned_to = null, assigned_at = null where id = v_intake.id;
    return 'split_review';
  end if;
  return 'split';
end
$$;

-- The intake ready to split, held by the caller: the receiver after the
-- scan, or a verifier at split review.
create or replace function app_intake_splitting(p_intake_id text) returns intakes
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes := app_intake_claimed(p_intake_id);
begin
  perform app_intake_require_step(v_intake, 'scan', 'split_review');
  if v_intake.scanned_at is null or v_intake.sources = '[]'::jsonb then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  return v_intake;
end
$$;

-- Each request's scan pages, in its page order, for the derived scans:
-- every matched page but test pages, of requests whose data is not
-- deleted. One row per request.
create or replace function app_intake_split_groups(p_intake_id text)
returns table (request_id text, account_id text, mode text, scan_pages integer[])
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.account_id, r.mode, array_agg(p.scan_page order by p.page, p.scan_page)
  from intake_pages p join requests r on r.id = p.request_id
  where p.intake_id = p_intake_id and not p.test_page and r.data_deleted_at is null
  group by r.id, r.account_id, r.mode
  order by r.id
$$;

-- What the Worker needs to build the derived scans: the intake's key and
-- uploads, and each request's scan pages.
create or replace function staff_intake_split_sources(p_intake_id text)
returns table (data_key_wrapped text, key_version integer, sources jsonb, groups jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('receiver', 'verifier');
  v_intake := app_intake_splitting(p_intake_id);
  return query select v_intake.data_key_wrapped, v_intake.key_version, v_intake.sources,
    (select coalesce(jsonb_agg(jsonb_build_object('request_id', g.request_id, 'account_id', g.account_id, 'mode', g.mode, 'scan_pages', to_jsonb(g.scan_pages))), '[]'::jsonb)
      from app_intake_split_groups(v_intake.id) g);
end
$$;

-- Step 4, Split: records the derived scans the Worker built and stored,
-- one per request, each from exactly that request's pages (refused if
-- the pages changed since the Worker read them). Answers the requests to
-- mark received: those still waiting on a return that brought a page that
-- is not a duplicate.
create or replace function staff_intake_split(p_intake_id text, p_scans jsonb)
returns table (request_id text, receive boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_group record;
  v_scan jsonb;
begin
  perform app_require_staff_role('receiver', 'verifier');
  v_intake := app_intake_splitting(p_intake_id);
  if jsonb_typeof(p_scans) is distinct from 'array'
    or jsonb_array_length(p_scans) <> (select count(*) from app_intake_split_groups(v_intake.id)) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  for v_group in select * from app_intake_split_groups(v_intake.id) loop
    select s into v_scan from jsonb_array_elements(p_scans) s where s->>'request_id' = v_group.request_id;
    if v_scan is null or (v_scan->'scan_pages') is distinct from to_jsonb(v_group.scan_pages) then
      perform app_raise('ERR_TRANSITION_INVALID');
    end if;
    insert into files (id, account_id, mode, purpose, object_key, sha256, page_count, byte_size, data_key_wrapped, key_version, created_at)
    values (v_scan->>'file_id', v_group.account_id, v_group.mode, 'scan', v_scan->>'object_key', v_scan->>'sha256',
      (v_scan->>'page_count')::integer, (v_scan->>'byte_size')::integer, v_scan->>'data_key_wrapped', (v_scan->>'key_version')::integer, app_now());
    update intake_pages p set derived_scan_file_id = v_scan->>'file_id'
    where p.intake_id = v_intake.id and p.request_id = v_group.request_id and not p.test_page;
    perform app_custody_append_request((select r from requests r where r.id = v_group.request_id), 'intake.split', jsonb_build_object(
      'intake_id', v_intake.id, 'file_id', v_scan->>'file_id', 'sha256', v_scan->>'sha256', 'scan_pages', to_jsonb(v_group.scan_pages)));
    request_id := v_group.request_id;
    receive := exists (
      select 1 from requests r where r.id = v_group.request_id and app_request_accepts_return(r)
        and not (r.status = 'processing' and r.status_detail = 'received'))
      and exists (select 1 from intake_pages p where p.intake_id = v_intake.id and p.request_id = v_group.request_id and not p.duplicate);
    return next;
  end loop;
end
$$;

-- Ends the split once its requests are marked received: the intake is
-- split, its claim released for the checks, and its upload due for
-- deletion now. Answers the upload's object keys for the Worker to remove.
create or replace function staff_intake_split_close(p_intake_id text) returns table (object_key text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('receiver', 'verifier');
  v_intake := app_intake_splitting(p_intake_id);
  update intakes set state = 'split', upload_delete_due = app_now(), assigned_to = null, assigned_at = null where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_INTAKE_SPLIT', 'intake', v_intake.id, null, null, '{}'::jsonb);
  return query select s->>'object_key' from jsonb_array_elements(v_intake.sources) s;
end
$$;

-- After the Worker removed a split intake's upload objects: forgets them.
-- Only once their deletion is due, so it never empties an upload still in
-- use.
create or replace function staff_intake_upload_removed(p_intake_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('receiver', 'verifier');
  update intakes set sources = '[]'::jsonb, upload_delete_due = null
  where id = p_intake_id and upload_delete_due <= app_now() and state <> 'open';
end
$$;

-- The request one transaction of the shared transition works on, bound
-- by staff_request_bind. The setting is an asserted ID, so it counts only
-- while the acting staff member holds an open intake with a page of that
-- request.
create or replace function app_current_staff_request_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id from requests r
  where app_caller_has_role('pfp_staff') and r.id = nullif(current_setting('pfp.staff_request', true), '')
    and exists (
      select 1 from intake_pages p join intakes i on i.id = p.intake_id
      where p.request_id = r.id and not p.test_page and i.closed_at is null and i.assigned_to = app_current_staff_id())
$$;

create or replace function app_current_staff_request_account_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.account_id from requests r where r.id = app_current_staff_request_id()
$$;

create or replace function app_current_staff_request_mode() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.mode from requests r where r.id = app_current_staff_request_id()
$$;

-- Binds one request of the claimed intake for the shared transition, with
-- the intake locked before the request (the lock order delete_data
-- takes).
create or replace function staff_request_bind(p_intake_id text, p_request_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('receiver', 'verifier', 'attester');
  v_intake := app_intake_claimed(p_intake_id);
  if not exists (select 1 from intake_pages p where p.intake_id = v_intake.id and p.request_id = p_request_id and not p.test_page) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform 1 from requests r where r.id = p_request_id for update;
  perform set_config('pfp.staff_request', p_request_id, true);
end
$$;

-- The outcome of one request of a split intake, by a verifier holding it
-- at its check step: which step the Worker takes through the shared
-- transition. Refused for a frozen account, and unless the request is
-- received and waiting. signed needs every page of the request in this
-- envelope, else the request goes to requires_action / missing_page. The
-- content and signature field checks come before it.
create or replace function staff_intake_outcome(p_intake_id text, p_request_id text, p_outcome text)
returns table (status text, status_detail text, outcome text, result_scan_file_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_request requests;
  v_file text;
begin
  perform app_require_staff_role('verifier');
  v_intake := app_intake_claimed(p_intake_id);
  perform app_intake_require_step(v_intake, 'check');
  if p_outcome not in ('signed', 'refused') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  select max(p.derived_scan_file_id) into v_file from intake_pages p
  where p.intake_id = v_intake.id and p.request_id = p_request_id and not p.test_page and not p.duplicate;
  if v_file is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  select * into v_request from requests r where r.id = p_request_id for update;
  if app_account_frozen(v_request.account_id) then
    perform app_raise('ERR_ACCOUNT_FROZEN');
  end if;
  if v_request.data_deleted_at is not null then
    perform app_raise('ERR_REQUEST_DATA_DELETED');
  end if;
  if not (v_request.status = 'processing' and v_request.status_detail = 'received') then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  if p_outcome = 'signed' and exists (
    select 1 from page_codes c where c.request_id = v_request.id and c.account_id = v_request.account_id and c.mode = v_request.mode
      and not exists (select 1 from intake_pages q where q.intake_id = v_intake.id and q.request_id = c.request_id and q.page = c.page and not q.test_page)) then
    return query select 'requires_action'::text, 'missing_page'::text, null::text, null::text;
    return;
  end if;
  return query select 'completed'::text, null::text, p_outcome, v_file;
end
$$;

-- Submitting a step's form releases the claim, so the next role can claim
-- the intake.
create or replace function staff_intake_submit(p_intake_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('receiver', 'verifier', 'attester', 'custodian');
  v_intake := app_intake_claimed(p_intake_id);
  update intakes set assigned_to = null, assigned_at = null where id = v_intake.id;
  return app_intake_next_step(v_intake.id);
end
$$;

-- The stored object a staff view of one page of an intake shows, derived
-- from the intake and page rows alone: upload (the uploaded file holding
-- the scan page, until the upload is deleted), envelope (the envelope
-- image), scan (the derived scan holding the page) or stamped (the
-- stamped PDF of the page's request). Test pages have no scan or stamped
-- view. Null when there is none.
create or replace function app_intake_object_key(p_intake intakes, p_scan_page integer, p_kind text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_first integer := 1;
  v_source jsonb;
begin
  if p_kind = 'envelope' then
    return p_intake.envelope_object_key;
  end if;
  if p_scan_page is null or p_scan_page not between 1 and p_intake.scan_page_count then
    return null;
  end if;
  if p_kind = 'upload' then
    for v_source in select s from jsonb_array_elements(p_intake.sources) s loop
      if p_scan_page < v_first + (v_source->>'pages')::integer then
        return v_source->>'object_key';
      end if;
      v_first := v_first + (v_source->>'pages')::integer;
    end loop;
    return null;
  end if;
  if p_kind = 'scan' then
    return (select f.object_key from intake_pages p join requests r on r.id = p.request_id
      join files f on f.id = p.derived_scan_file_id and f.account_id = r.account_id and f.mode = r.mode
      where p.intake_id = p_intake.id and p.scan_page = p_scan_page and not p.test_page and f.deleted_at is null and f.data_key_wrapped is not null);
  end if;
  if p_kind = 'stamped' then
    return (select r.stamped_object_key from intake_pages p join requests r on r.id = p.request_id
      where p.intake_id = p_intake.id and p.scan_page = p_scan_page and not p.test_page and r.data_deleted_at is null);
  end if;
  return null;
end
$$;

-- A staff document view: for a page of an open intake held by the
-- caller, the object to show, audited. No row, and no audit, when the
-- caller does not hold the intake or there is no such object; the Worker
-- then mints no link.
create or replace function staff_page_view(p_intake_id text, p_scan_page integer, p_kind text)
returns table (object_key text, staff_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('receiver', 'verifier', 'attester');
  v_intake intakes;
  v_key text;
begin
  select * into v_intake from intakes i where i.id = p_intake_id and i.closed_at is null and i.assigned_to = v_staff;
  if v_intake.id is null then
    return;
  end if;
  v_key := app_intake_object_key(v_intake, p_scan_page, p_kind);
  if v_key is null then
    return;
  end if;
  perform app_audit('AUDIT_STAFF_DOCUMENT_VIEWED', 'intake', v_intake.id, null, null, jsonb_build_object('scan_page', p_scan_page, 'kind', p_kind));
  return query select v_key, v_staff;
end
$$;

-- The files Worker's staff door (/s/{link}): re-checks at fetch time that
-- the intake is open and still held by the staff member the link was
-- minted for, that they are enabled and hold a role that may view, and
-- that the link's object is the one the intake and page rows name now.
-- Answers how to open it; no row on any mismatch.
create or replace function files_resolve_staff_link(p_intake_id text, p_scan_page integer, p_staff_id text, p_object_key text, p_kind text)
returns table (
  account_id text, mode text, subject_id text, data_key_wrapped text, key_version integer, document_kind text, document_id text,
  request_id text, stamped_layout text, file_id text, file_object_key text, file_data_key_wrapped text, file_key_version integer
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  select i.* into v_intake from intakes i join staff s on s.id = i.assigned_to
  where i.id = p_intake_id and i.closed_at is null and i.assigned_to = p_staff_id and s.disabled_at is null
    and exists (select 1 from staff_roles g where g.staff_id = s.id and g.role in ('receiver', 'verifier', 'attester') and g.revoked_at is null);
  if v_intake.id is null or app_intake_object_key(v_intake, p_scan_page, p_kind) is distinct from p_object_key then
    return;
  end if;
  if p_kind in ('upload', 'envelope') then
    return query select 'intake'::text, 'none'::text, v_intake.id, v_intake.data_key_wrapped, v_intake.key_version, 'intake_scan'::text, p_object_key,
      null::text, null::text, null::text, null::text, null::text, null::integer;
    return;
  end if;
  if p_kind = 'scan' then
    return query select f.account_id, f.mode, f.id, f.data_key_wrapped, f.key_version, 'result_scan'::text, f.id,
      null::text, null::text, null::text, null::text, null::text, null::integer
    from files f where f.object_key = p_object_key and f.deleted_at is null;
    return;
  end if;
  return query select r.account_id, r.mode, r.id, r.data_key_wrapped, r.key_version, 'stamped'::text, p_object_key,
    r.id, r.stamped_layout, f.id, f.object_key, f.data_key_wrapped, f.key_version
  from requests r left join files f on f.id = r.file_id and f.account_id = r.account_id and f.mode = r.mode and f.deleted_at is null
  where r.stamped_object_key = p_object_key;
end
$$;

grant execute on function staff_work_list(), staff_claim_intake(text), staff_release_intake(text), staff_pickup_log(text, text, integer, timestamptz),
  staff_intake_open(text, text, jsonb, jsonb, jsonb), staff_intake_read(text), staff_intake_match(text, integer, text, text, text),
  staff_intake_match_hint(text, integer, text, text[]), staff_intake_finish_scan(text), staff_intake_split_sources(text),
  staff_intake_split(text, jsonb), staff_intake_split_close(text), staff_intake_upload_removed(text), staff_request_bind(text, text),
  staff_intake_outcome(text, text, text), staff_intake_submit(text), staff_page_view(text, integer, text) to pfp_staff;
grant execute on function files_resolve_staff_link(text, integer, text, text, text) to pfp_public;
grant execute on function app_now(), app_current_staff_request_id(), app_current_staff_request_account_id(), app_current_staff_request_mode() to pfp_staff;

-- The bound request's rows, for the shared transition and the event it
-- records: the request (never its link token HMACs), its fields, charges,
-- tracking events and events, and the outbox rows of its events.
do $$
begin
  execute (
    select format('grant select (%s) on requests to pfp_staff', string_agg(quote_ident(attname), ', ' order by attnum))
    from pg_attribute
    where attrelid = 'public.requests'::regclass and attnum > 0 and not attisdropped
      and attname not in ('signer_token_hmac', 'signer_link_hmac', 'pdf_token_hmac')
  );
end
$$;
grant update (status, status_detail, outcome, updated_at, received_at, completed_at, canceled_at, result_scan_file_id,
  signer_token_hmac, signer_link_hmac, pdf_token_hmac) on requests to pfp_staff;
create policy staff_request on requests to pfp_staff
  using (id = app_current_staff_request_id())
  with check (id = app_current_staff_request_id());

grant select on signature_fields, outbound_events to pfp_staff;
create policy staff_request on signature_fields for select to pfp_staff using (request_id = app_current_staff_request_id());
create policy staff_request on outbound_events for select to pfp_staff using (request_id = app_current_staff_request_id());

grant select, update on request_charges to pfp_staff;
create policy staff_request on request_charges to pfp_staff
  using (request_id = app_current_staff_request_id())
  with check (request_id = app_current_staff_request_id());

-- Events of the bound request's account and mode are readable, so a new
-- event still sorts after the account's last one; only the request's own
-- may be written.
grant select on events to pfp_staff;
grant insert (id, account_id, mode, type, object_id, request_id, snapshot_sealed, api_version, created_at) on events to pfp_staff;
create policy staff_request on events to pfp_staff
  using (account_id = app_current_staff_request_account_id() and mode = app_current_staff_request_mode())
  with check (request_id = app_current_staff_request_id() and account_id = app_current_staff_request_account_id()
    and mode = app_current_staff_request_mode());
grant insert on event_outbox to pfp_staff;
create policy staff_request on event_outbox for insert to pfp_staff
  with check (account_id = app_current_staff_request_account_id() and mode = app_current_staff_request_mode()
    and event_id in (select e.id from events e where e.request_id = app_current_staff_request_id()));
