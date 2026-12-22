-- The checks of a split intake's requests, as pfp_staff: the verifier's
-- content check (each scanned page against our stamped page) and field
-- check (each signature field of the pages this envelope brought), the
-- outcome they lead to, the attester's look at the paper when the request
-- ordered it, and corrections. Each step function checks its role, then
-- the caller's claim on the intake (app_intake_claimed), then the step,
-- and refuses a frozen account's request (ERR_ACCOUNT_FROZEN). The
-- outcome itself is the shared transition (transitionSignatureRequest),
-- which the staff Worker runs after staff_request_bind; these functions
-- decide which step it takes.
--
-- Every entry is a custody entry on the request's chain. A wrong entry is
-- never edited away: a correction names the seq it corrects, the field,
-- the new value and a reason code, and the stored value follows it.

-- One request of the claimed intake that the intake brought pages of for
-- its checks (no test page and not only duplicates), locked, with the
-- derived scan holding those pages. Refused for a frozen account and for
-- deleted data.
create or replace function app_intake_checked_request(p_intake intakes, p_request_id text)
returns table (request requests, scan_file_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
  v_file text;
begin
  select max(p.derived_scan_file_id) into v_file from intake_pages p
  where p.intake_id = p_intake.id and p.request_id = p_request_id and not p.test_page and not p.duplicate;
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
  return query select v_request, v_file;
end
$$;

-- The pages this intake brought of the request, for its checks.
create or replace function app_intake_checked_pages(p_intake_id text, p_request_id text) returns setof intake_pages
language sql stable security definer set search_path = public, pg_temp as $$
  select p.* from intake_pages p
  where p.intake_id = p_intake_id and p.request_id = p_request_id and not p.test_page and not p.duplicate and p.derived_scan_file_id is not null
$$;

-- The signature fields on those pages.
create or replace function app_intake_checked_fields(p_intake_id text, p_request requests) returns setof signature_fields
language sql stable security definer set search_path = public, pg_temp as $$
  select f.* from signature_fields f
  where f.request_id = p_request.id and f.account_id = p_request.account_id and f.mode = p_request.mode
    and f.page in (select p.page from app_intake_checked_pages(p_intake_id, p_request.id) p)
$$;

-- What a signed return of the request leads to, from the checks recorded
-- for this intake's pages: requires_action with the first problem found
-- (a page of the request this envelope lacks, a page that differs, a
-- blank field, a field nobody can tell), processing / attesting when the
-- request ordered an attestation, else completed / signed.
create or replace function app_intake_signed_verdict(p_intake_id text, p_request requests)
returns table (status text, status_detail text, outcome text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if exists (
    select 1 from page_codes c where c.request_id = p_request.id and c.account_id = p_request.account_id and c.mode = p_request.mode
      and c.page not in (select p.page from app_intake_checked_pages(p_intake_id, p_request.id) p)) then
    return query select 'requires_action'::text, 'missing_page'::text, null::text;
  elsif exists (select 1 from app_intake_checked_pages(p_intake_id, p_request.id) p where p.content_result = 'differs') then
    return query select 'requires_action'::text, 'content_mismatch'::text, null::text;
  elsif exists (select 1 from app_intake_checked_fields(p_intake_id, p_request) f where f.result = 'blank') then
    return query select 'requires_action'::text, 'blank_field'::text, null::text;
  elsif exists (select 1 from app_intake_checked_fields(p_intake_id, p_request) f where f.result = 'unclear') then
    return query select 'requires_action'::text, 'unreadable'::text, null::text;
  elsif p_request.attestation then
    return query select 'processing'::text, 'attesting'::text, null::text;
  else
    return query select 'completed'::text, null::text, 'signed'::text;
  end if;
end
$$;

-- The custody seq of the latest content result of a scan page, or field
-- result of a field, recorded for this intake: what a correction names.
create or replace function app_intake_check_seq(p_intake_id text, p_request_id text, p_field text, p_target integer) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select max(c.seq) from custody_events c
  where c.chain = 'request:' || p_request_id and c.body->>'intake_id' = p_intake_id
    and ((p_field = 'content_result' and c.type in ('content.checked', 'correction') and c.body->>'scan_page' = p_target::text)
      or (p_field = 'field_result' and c.type in ('field.checked', 'correction') and c.body->>'position' = p_target::text))
    and (c.type <> 'correction' or c.body->>'field' = p_field)
$$;

-- The check sheet of one request of the claimed intake: each page it
-- brought with its content result, and each signature field on those
-- pages with its rectangle in the caller's page coordinates, its result
-- (each result with the custody seq of its latest entry), and the transform its page was stamped with (page_codes.stamp_matrix),
-- which the console applies to draw it on the stamped page. No content
-- and no signer data. The claim is enough: a verifier re-opened for a
-- correction reads it at any step.
create or replace function staff_check_sheet(p_intake_id text, p_request_id text)
returns table (request_id text, status text, status_detail text, attestation boolean, pages jsonb, fields jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_request requests;
begin
  perform app_require_staff_role('verifier', 'attester');
  v_intake := app_intake_claimed(p_intake_id);
  select (c.request).* into v_request from app_intake_checked_request(v_intake, p_request_id) c;
  return query select v_request.id, v_request.status, v_request.status_detail, v_request.attestation,
    (select coalesce(jsonb_agg(jsonb_build_object('scan_page', p.scan_page, 'page', p.page, 'content_result', p.content_result,
        'seq', app_intake_check_seq(v_intake.id, v_request.id, 'content_result', p.scan_page)) order by p.page, p.scan_page), '[]'::jsonb)
      from app_intake_checked_pages(v_intake.id, v_request.id) p),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'position', f.position, 'page', f.page, 'kind', f.kind, 'x', f.x, 'y', f.y, 'width', f.width, 'height', f.height, 'result', f.result,
        'seq', app_intake_check_seq(v_intake.id, v_request.id, 'field_result', f.position),
        'stamp_matrix', coalesce(to_jsonb(c.stamp_matrix), '[1, 0, 0, 1, 0, 0]'::jsonb)) order by f.position), '[]'::jsonb)
      from app_intake_checked_fields(v_intake.id, v_request) f
      left join page_codes c on c.request_id = f.request_id and c.account_id = f.account_id and c.mode = f.mode and c.page = f.page);
end
$$;

-- The verifier's checks are taken while the request waits on them.
create or replace function app_intake_checking(p_intake_id text, p_request_id text) returns requests
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_request requests;
begin
  v_intake := app_intake_claimed(p_intake_id);
  perform app_intake_require_step(v_intake, 'check');
  select (c.request).* into v_request from app_intake_checked_request(v_intake, p_request_id) c;
  if not (v_request.status = 'processing' and v_request.status_detail = 'received') then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  return v_request;
end
$$;

-- Content check: one page this intake brought, matches or differs from
-- our stamped page. Ticking it again before the outcome records the new
-- tick; after the outcome only a correction changes it. Answers the
-- custody seq.
create or replace function staff_content_check(p_intake_id text, p_request_id text, p_scan_page integer, p_result text) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('verifier');
  v_request requests;
  v_page intake_pages;
begin
  v_request := app_intake_checking(p_intake_id, p_request_id);
  if p_result not in ('matches', 'differs') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  select * into v_page from app_intake_checked_pages(p_intake_id, v_request.id) p where p.scan_page = p_scan_page;
  if v_page.intake_id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  update intake_pages set content_result = p_result, content_checked_by = v_staff where intake_id = v_page.intake_id and scan_page = v_page.scan_page;
  return app_custody_append_request(v_request, 'content.checked', jsonb_build_object(
    'intake_id', v_page.intake_id, 'scan_page', v_page.scan_page, 'page', v_page.page, 'result', p_result));
end
$$;

-- Field check: one signature field on a page this intake brought, signed,
-- blank, unclear or alternative_method (a stamp, a mark, an assistive
-- device). Answers the custody seq.
create or replace function staff_field_check(p_intake_id text, p_request_id text, p_position integer, p_result text) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('verifier');
  v_request requests;
  v_field signature_fields;
begin
  v_request := app_intake_checking(p_intake_id, p_request_id);
  if p_result not in ('signed', 'blank', 'unclear', 'alternative_method') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  select * into v_field from app_intake_checked_fields(p_intake_id, v_request) f where f.position = p_position;
  if v_field.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  update signature_fields set result = p_result, checked_by = v_staff where id = v_field.id;
  return app_custody_append_request(v_request, 'field.checked', jsonb_build_object(
    'intake_id', p_intake_id, 'position', v_field.position, 'page', v_field.page, 'result', p_result));
end
$$;

-- The outcome of one request of the claimed intake, by the verifier at
-- its check step, once every page this intake brought has its content
-- result and every field on them its result (ERR_CHECKS_INCOMPLETE
-- otherwise): which step the Worker takes through the shared transition.
-- refused completes as refused. signed goes as app_intake_signed_verdict
-- says. Refused for a frozen account, and unless the request is received
-- and waiting.
create or replace function staff_intake_outcome(p_intake_id text, p_request_id text, p_outcome text)
returns table (status text, status_detail text, outcome text, result_scan_file_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
  v_file text;
begin
  perform app_require_staff_role('verifier');
  if p_outcome not in ('signed', 'refused') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  v_request := app_intake_checking(p_intake_id, p_request_id);
  if exists (select 1 from app_intake_checked_pages(p_intake_id, v_request.id) p where p.content_result is null)
    or exists (select 1 from app_intake_checked_fields(p_intake_id, v_request) f where f.result is null) then
    perform app_raise('ERR_CHECKS_INCOMPLETE');
  end if;
  select max(p.derived_scan_file_id) into v_file from app_intake_checked_pages(p_intake_id, v_request.id) p;
  if p_outcome = 'refused' then
    return query select 'completed'::text, null::text, 'refused'::text, v_file;
    return;
  end if;
  return query select v.status, v.status_detail, v.outcome, case when v.status = 'completed' then v_file end
    from app_intake_signed_verdict(p_intake_id, v_request) v;
end
$$;

-- Attestation: the attester's fixed checklist (pen_impression,
-- surface_ink, varying_pressure, no_toner_sheen, each true or false, and
-- examined_original, which must be true) and one of three outcomes, for a
-- request waiting on the attestation it ordered. no_sign_of_printing and
-- alternative_method complete it as signed; printed as rejected.
create or replace function staff_attest(p_intake_id text, p_request_id text, p_checklist jsonb, p_outcome text)
returns table (status text, status_detail text, outcome text, result_scan_file_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('attester');
  v_intake intakes;
  v_checked record;
begin
  v_intake := app_intake_claimed(p_intake_id);
  perform app_intake_require_step(v_intake, 'attest');
  select * into v_checked from app_intake_checked_request(v_intake, p_request_id);
  if not ((v_checked.request).status = 'processing' and (v_checked.request).status_detail = 'attesting' and (v_checked.request).attestation) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  if p_outcome not in ('no_sign_of_printing', 'printed', 'alternative_method') or jsonb_typeof(p_checklist) is distinct from 'object'
    or (select array_agg(k order by k) from jsonb_object_keys(p_checklist) k)
      is distinct from array['examined_original', 'no_toner_sheen', 'pen_impression', 'surface_ink', 'varying_pressure']
    or exists (select 1 from jsonb_each(p_checklist) e where jsonb_typeof(e.value) <> 'boolean')
    or p_checklist->'examined_original' is distinct from 'true'::jsonb then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  insert into attestations (request_id, account_id, mode, intake_id, staff_id, checklist, outcome, attested_at)
  values ((v_checked.request).id, (v_checked.request).account_id, (v_checked.request).mode, v_intake.id, v_staff, p_checklist, p_outcome, app_now());
  perform app_custody_append_request(v_checked.request, 'attestation.recorded', jsonb_build_object(
    'intake_id', v_intake.id, 'outcome', p_outcome, 'checklist', p_checklist));
  return query select 'completed'::text, null::text, case p_outcome when 'printed' then 'rejected' else 'signed' end, v_checked.scan_file_id;
end
$$;

-- An admin re-opens a split intake for a correction by assigning it to a
-- verifier who holds no other claim, whatever its next step. A closed one
-- (completed or missing_page; its paper filed or shredded) opens again as
-- split; it closes again once the verifier submits, its paper already
-- disposed of.
create or replace function staff_assign_for_correction(p_intake_id text, p_staff_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('admin');
  perform 1 from staff s where s.id = p_staff_id for update;
  select * into v_intake from intakes where id = p_intake_id for update;
  if v_intake.id is null or not (v_intake.state = 'split' or v_intake.state in ('completed', 'missing_page')) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if v_intake.assigned_to is not null or not app_staff_has_role(p_staff_id, 'verifier')
    or not exists (select 1 from staff s where s.id = p_staff_id and s.disabled_at is null)
    or exists (select 1 from intakes o where o.assigned_to = p_staff_id) then
    perform app_raise('ERR_STAFF_CLAIM_REFUSED');
  end if;
  update intakes set state = 'split', closed_at = null, assigned_to = p_staff_id, assigned_at = app_now() where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_INTAKE_REOPENED', 'intake', v_intake.id, null, null, jsonb_build_object(
    'assigned_to', p_staff_id, 'was_closed', v_intake.closed_at is not null));
end
$$;

-- A correction of one check entry by a verifier holding a claim on the
-- intake (at its check step, or re-opened by an admin): field is
-- content_result (target: the scan page) or field_result (target: the
-- field's position), seq names the custody entry it corrects (that
-- entry's check or an earlier correction of the same target), the reason
-- is a code. The stored value follows the correction. Answers what the
-- Worker does next: the request's status before, and the step a signed
-- return now leads to, for a request that waits in requires_action on its
-- checks.
create or replace function staff_correct_check(p_intake_id text, p_request_id text, p_correction jsonb)
returns table (seq integer, status text, status_detail text, verdict_status text, verdict_detail text, verdict_outcome text, result_scan_file_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('verifier');
  v_intake intakes;
  v_checked record;
  v_field text := p_correction->>'field';
  v_target integer;
  v_value text := p_correction->>'value';
  v_entry custody_events;
  v_previous text;
  v_seq integer;
begin
  v_intake := app_intake_claimed(p_intake_id);
  select * into v_checked from app_intake_checked_request(v_intake, p_request_id);
  if jsonb_typeof(p_correction->'target') is distinct from 'number' or jsonb_typeof(p_correction->'seq') is distinct from 'number'
    or coalesce(p_correction->>'reason', '') not in ('miskeyed', 'wrong_page_match', 'wrong_field_result', 'wrong_postmark', 'other') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  v_target := (p_correction->>'target')::integer;
  select * into v_entry from custody_events c
  where c.chain = 'request:' || (v_checked.request).id and c.seq = (p_correction->>'seq')::integer
    and c.body->>'intake_id' = v_intake.id
    and ((v_field = 'content_result' and c.type in ('content.checked', 'correction') and c.body->>'scan_page' = v_target::text)
      or (v_field = 'field_result' and c.type in ('field.checked', 'correction') and c.body->>'position' = v_target::text))
    and (c.type <> 'correction' or c.body->>'field' = v_field);
  if v_entry.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if v_field = 'content_result' then
    select p.content_result into v_previous from app_intake_checked_pages(v_intake.id, (v_checked.request).id) p where p.scan_page = v_target;
  else
    select f.result into v_previous from app_intake_checked_fields(v_intake.id, v_checked.request) f where f.position = v_target;
  end if;
  if v_previous is null or v_previous = v_value
    or (v_field = 'content_result' and v_value not in ('matches', 'differs'))
    or (v_field = 'field_result' and v_value not in ('signed', 'blank', 'unclear', 'alternative_method')) then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  if v_field = 'content_result' then
    update intake_pages set content_result = v_value, content_checked_by = v_staff where intake_id = v_intake.id and scan_page = v_target;
  else
    update signature_fields set result = v_value, checked_by = v_staff where request_id = (v_checked.request).id and position = v_target;
  end if;
  v_seq := app_custody_append_request(v_checked.request, 'correction', jsonb_strip_nulls(jsonb_build_object(
    'corrects_seq', v_entry.seq, 'intake_id', v_intake.id, 'field', v_field,
    'scan_page', case when v_field = 'content_result' then v_target end, 'position', case when v_field = 'field_result' then v_target end,
    'value', v_value, 'previous', v_previous, 'reason', p_correction->>'reason')));
  return query select v_seq, (v_checked.request).status, (v_checked.request).status_detail, v.status, v.status_detail, v.outcome,
      case when v.status = 'completed' then v_checked.scan_file_id end
    from app_intake_signed_verdict(v_intake.id, v_checked.request) v;
end
$$;

grant execute on function staff_check_sheet(text, text), staff_content_check(text, text, integer, text), staff_field_check(text, text, integer, text),
  staff_intake_outcome(text, text, text), staff_attest(text, text, jsonb, text), staff_assign_for_correction(text, text),
  staff_correct_check(text, text, jsonb) to pfp_staff;

-- The roles that write a request's event snapshot read the one bound
-- request's attestation (pfp_app reads its own, account-policies.sql).
grant select on attestations to pfp_staff, pfp_deadlines, pfp_provider;
create policy staff_request on attestations for select to pfp_staff using (request_id = app_current_staff_request_id());
create policy deadline_request on attestations for select to pfp_deadlines using (request_id = app_current_deadline_request_id());
create policy provider_request on attestations for select to pfp_provider using (request_id = app_current_provider_request_id());
