-- The review of a split intake's requests, as pfp_staff: one answer per
-- request for the pages this envelope brought, the status it leads to, the
-- look at the ink when the request ordered it, and re-opening. Each
-- function checks for a staff role, then the caller's claim on the intake
-- (app_intake_claimed), then the step, and refuses a frozen account's
-- request (ERR_ACCOUNT_FROZEN). The status change itself is the shared
-- transition (transitionSignatureRequest), which the staff Worker runs
-- after staff_request_bind; these functions decide which step it takes.
--
-- Every answer is a custody entry on the request's chain. A changed answer
-- is an entry of its own, naming the seq of the one it replaces.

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

-- What an answer leads to: refused completes as refused whatever is
-- missing; a page of the request this envelope lacks is missing_page; then
-- the problem named; then attesting when the request ordered an
-- attestation, else completed / signed.
create or replace function app_intake_review_verdict(p_intake_id text, p_request requests, p_answer text)
returns table (status text, status_detail text, outcome text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_answer = 'refused' then
    return query select 'completed'::text, null::text, 'refused'::text;
  elsif exists (
    select 1 from page_codes c where c.request_id = p_request.id and c.account_id = p_request.account_id and c.mode = p_request.mode
      and c.page not in (select p.page from app_intake_checked_pages(p_intake_id, p_request.id) p)) then
    return query select 'requires_action'::text, 'missing_page'::text, null::text;
  elsif p_answer <> 'signed' then
    return query select 'requires_action'::text, p_answer, null::text;
  elsif p_request.attestation then
    return query select 'processing'::text, 'attesting'::text, null::text;
  else
    return query select 'completed'::text, null::text, 'signed'::text;
  end if;
end
$$;

-- The review sheet of one request of the claimed intake: its current
-- answer from this envelope, each page it brought, and each signature
-- field on those pages with its rectangle in the caller's page
-- coordinates, its result, and the transform its page was stamped with
-- (page_codes.stamp_matrix), which the console applies to draw it on the
-- stamped page. No content and no signer data.
create or replace function staff_check_sheet(p_intake_id text, p_request_id text)
returns table (request_id text, status text, status_detail text, attestation boolean, answer text, blank_fields integer[], pages jsonb, fields jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_request requests;
  v_review intake_reviews;
begin
  perform app_require_staff_role('staff');
  v_intake := app_intake_claimed(p_intake_id);
  select (c.request).* into v_request from app_intake_checked_request(v_intake, p_request_id) c;
  select * into v_review from intake_reviews w where w.intake_id = v_intake.id and w.request_id = v_request.id;
  return query select v_request.id, v_request.status, v_request.status_detail, v_request.attestation, v_review.answer, coalesce(v_review.blank_fields, '{}'),
    (select coalesce(jsonb_agg(jsonb_build_object('scan_page', p.scan_page, 'page', p.page) order by p.page, p.scan_page), '[]'::jsonb)
      from app_intake_checked_pages(v_intake.id, v_request.id) p),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'position', f.position, 'page', f.page, 'kind', f.kind, 'x', f.x, 'y', f.y, 'width', f.width, 'height', f.height, 'result', f.result,
        'stamp_matrix', coalesce(to_jsonb(c.stamp_matrix), '[1, 0, 0, 1, 0, 0]'::jsonb)) order by f.position), '[]'::jsonb)
      from app_intake_checked_fields(v_intake.id, v_request) f
      left join page_codes c on c.request_id = f.request_id and c.account_id = f.account_id and c.mode = f.mode and c.page = f.page);
end
$$;

-- The answer to one request's pages, by the staff member holding the
-- envelope: signed, blank_field (with the positions of the blank fields),
-- content_mismatch, unreadable or refused. A first answer needs the
-- request received and waiting. Any later one replaces it: the same answer
-- changes nothing, another is logged as a correction, and moves the
-- request only while it waits on this answer (a problem it named, or the
-- ink check); a request completed or waiting on a missing page keeps its
-- status. Answers what the Worker does next: whether anything changed,
-- whether it was a correction, and the step to take, if any.
create or replace function staff_review(p_intake_id text, p_request_id text, p_answer text, p_blank_fields integer[])
returns table (changed boolean, correction boolean, moves boolean, status text, status_detail text, outcome text, result_scan_file_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff');
  v_intake intakes;
  v_checked record;
  v_request requests;
  v_blank integer[] := array(select distinct b from unnest(p_blank_fields) b order by b);
  v_review intake_reviews;
  v_verdict record;
  v_seq integer;
begin
  v_intake := app_intake_claimed(p_intake_id);
  select * into v_checked from app_intake_checked_request(v_intake, p_request_id);
  v_request := v_checked.request;
  if p_answer is null or p_answer not in ('signed', 'blank_field', 'content_mismatch', 'unreadable', 'refused')
    or (p_answer = 'blank_field') <> (cardinality(v_blank) > 0)
    or exists (select 1 from unnest(v_blank) b where b not in (select f.position from app_intake_checked_fields(v_intake.id, v_request) f)) then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  select * into v_review from intake_reviews w where w.intake_id = v_intake.id and w.request_id = v_request.id for update;
  correction := v_review.intake_id is not null;
  if app_intake_superseded(v_intake.id, v_request.id) or v_request.status in ('canceled', 'expired')
    or (not correction and not (v_request.status = 'processing' and v_request.status_detail = 'received')) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  changed := not correction or v_review.answer <> p_answer or v_review.blank_fields <> v_blank;
  if not changed then
    moves := false;
    return next;
    return;
  end if;
  update signature_fields s set
    result = case p_answer when 'signed' then 'signed' when 'unreadable' then 'unclear'
      when 'blank_field' then case when s.position = any(v_blank) then 'blank' else 'signed' end end,
    checked_by = case when p_answer in ('signed', 'unreadable', 'blank_field') then v_staff end
  where s.id in (select f.id from app_intake_checked_fields(v_intake.id, v_request) f);
  if correction then
    v_seq := app_custody_append_request(v_request, 'correction', jsonb_build_object(
      'corrects_seq', v_review.custody_seq, 'intake_id', v_intake.id,
      'value', jsonb_build_object('answer', p_answer, 'blank_fields', to_jsonb(v_blank)),
      'previous', jsonb_build_object('answer', v_review.answer, 'blank_fields', to_jsonb(v_review.blank_fields))));
  else
    v_seq := app_custody_append_request(v_request, 'request.reviewed', jsonb_build_object(
      'intake_id', v_intake.id, 'answer', p_answer, 'blank_fields', to_jsonb(v_blank)));
  end if;
  insert into intake_reviews (intake_id, request_id, answer, blank_fields, custody_seq, reviewed_by, reviewed_at)
  values (v_intake.id, v_request.id, p_answer, v_blank, v_seq, v_staff, app_now())
  on conflict (intake_id, request_id) do update set answer = excluded.answer, blank_fields = excluded.blank_fields,
    custody_seq = excluded.custody_seq, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at;
  select * into v_verdict from app_intake_review_verdict(v_intake.id, v_request, p_answer);
  moves := not correction or (
    ((v_request.status = 'requires_action' and v_request.status_detail in ('content_mismatch', 'blank_field', 'unreadable'))
      or (v_request.status = 'processing' and v_request.status_detail = 'attesting'))
    and (v_verdict.status, v_verdict.status_detail) is distinct from (v_request.status, v_request.status_detail));
  status := v_verdict.status;
  status_detail := v_verdict.status_detail;
  outcome := v_verdict.outcome;
  result_scan_file_id := case when v_verdict.status = 'completed' then v_checked.scan_file_id end;
  return next;
end
$$;

-- Attestation: one finding on the paper, for a request waiting on the
-- attestation it ordered. no_sign_of_printing and alternative_method
-- complete it as signed; printed as rejected.
create or replace function staff_attest(p_intake_id text, p_request_id text, p_outcome text)
returns table (status text, status_detail text, outcome text, result_scan_file_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff');
  v_intake intakes;
  v_checked record;
begin
  v_intake := app_intake_claimed(p_intake_id);
  perform app_intake_require_step(v_intake, 'attest');
  select * into v_checked from app_intake_checked_request(v_intake, p_request_id);
  if not ((v_checked.request).status = 'processing' and (v_checked.request).status_detail = 'attesting' and (v_checked.request).attestation)
    or app_intake_superseded(v_intake.id, p_request_id) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  if p_outcome is null or p_outcome not in ('no_sign_of_printing', 'printed', 'alternative_method') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  insert into attestations (request_id, account_id, mode, intake_id, staff_id, outcome, attested_at)
  values ((v_checked.request).id, (v_checked.request).account_id, (v_checked.request).mode, v_intake.id, v_staff, p_outcome, app_now());
  perform app_custody_append_request(v_checked.request, 'attestation.recorded', jsonb_build_object(
    'intake_id', v_intake.id, 'outcome', p_outcome));
  return query select 'completed'::text, null::text, case p_outcome when 'printed' then 'rejected' else 'signed' end, v_checked.scan_file_id;
end
$$;

-- An admin takes back a finished envelope (completed or missing_page; its
-- paper filed or shredded) to change an answer. It opens again as split,
-- held by them, and closes again once they put it back.
create or replace function staff_reopen_intake(p_intake_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('admin');
  v_intake intakes;
begin
  perform 1 from staff s where s.id = v_staff for update;
  select * into v_intake from intakes where id = p_intake_id for update;
  if v_intake.id is null or v_intake.state not in ('completed', 'missing_page') then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if exists (select 1 from intakes o where o.assigned_to = v_staff) then
    perform app_raise('ERR_STAFF_CLAIM_REFUSED');
  end if;
  update intakes set state = 'split', closed_at = null, assigned_to = v_staff, assigned_at = app_now() where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_INTAKE_REOPENED', 'intake', v_intake.id, null, null, '{}'::jsonb);
end
$$;

grant execute on function staff_check_sheet(text, text), staff_review(text, text, text, integer[]), staff_attest(text, text, text),
  staff_reopen_intake(text) to pfp_staff;

-- The roles that write a request's event snapshot read the one bound
-- request's attestation (pfp_app reads its own, account-policies.sql).
grant select on attestations to pfp_staff, pfp_deadlines, pfp_provider;
create policy staff_request on attestations for select to pfp_staff using (request_id = app_current_staff_request_id());
create policy deadline_request on attestations for select to pfp_deadlines using (request_id = app_current_deadline_request_id());
create policy provider_request on attestations for select to pfp_provider using (request_id = app_current_provider_request_id());
