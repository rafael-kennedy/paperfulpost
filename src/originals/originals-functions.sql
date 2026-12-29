-- The paper of each request once it arrives: staff file it in a
-- numbered sleeve or shreds it at the end of an intake
-- (step file, under the envelope's claim), later shreds what the shred
-- list says is due, and mails the releases account users confirmed. The
-- caller extends a hold and asks for a release; the account user confirms
-- a release with a fresh step-up. A request is closed (requests.closed_at)
-- once it is completed and its paper has its disposition: filed for a
-- hold, shredded or released.
--
-- Later disposals act on a request whose intake is closed, so they bind
-- the request through its originals row (bound_by, bound_xact) for the
-- rest of their transaction: app_current_staff_request_id accepts it, and
-- the event, charges and receipt that follow are written as for an intake
-- binding. Nothing here shows document content.

-- The paper pages of an intake: every matched page but test pages and
-- duplicates, which go to the shred list on their own.
create or replace function app_intake_paper_pages(p_intake_id text) returns setof intake_pages
language sql stable security definer set search_path = public, pg_temp as $$
  select p.* from intake_pages p where p.intake_id = p_intake_id and not p.test_page and not p.duplicate
$$;

create or replace function app_request_ended(p_request requests) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select p_request.status in ('completed', 'canceled', 'expired')
$$;

-- Whether a request's paper may be shredded now, and why: its data was
-- deleted, its hold ended, or it ended and keeps no paper (a destroy
-- disposition, or no outcome to hold paper for). Never under legal hold,
-- and never while a confirmed release waits to be mailed. Null otherwise.
create or replace function app_original_shred_reason(p_request requests, p_hold_until timestamptz, p_release_status text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_request.legal_hold or p_release_status is not distinct from 'confirmed' then null
    when p_request.data_deleted_at is not null then 'delete_data'
    when p_hold_until is not null and p_hold_until <= app_now() then 'hold_expired'
    when p_request.status = 'completed' and p_request.disposition = 'destroy' then 'destroy_after_outcome'
    when p_request.status in ('canceled', 'expired') then 'request_ended'
  end
$$;

-- The latest by which shredding for that reason is due: 14 days after the
-- outcome or the end, at once otherwise.
create or replace function app_original_shred_due(p_request requests, p_reason text, p_hold_until timestamptz) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case p_reason
    when 'hold_expired' then p_hold_until
    when 'delete_data' then p_request.data_deleted_at
    else coalesce(p_request.completed_at, p_request.canceled_at, p_request.updated_at) + interval '14 days'
  end
$$;

-- Closes a completed request whose paper has its disposition: shredded,
-- released, or filed for a hold. Answers whether it closed now.
create or replace function app_request_close_if_done(p_request_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update requests r set closed_at = app_now()
  where r.id = p_request_id and r.status = 'completed' and r.closed_at is null
    and exists (select 1 from originals o where o.request_id = r.id
      and (o.status in ('destroyed', 'released') or (o.status = 'held' and r.disposition = 'hold' and o.hold_until is not null)));
  return found;
end
$$;

-- Lets this transaction write the request's event, charges and receipt as
-- the staff member acting on its original.
create or replace function app_original_bind(p_request_id text, p_staff_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update originals set bound_by = p_staff_id, bound_xact = txid_current()::text where request_id = p_request_id;
  perform set_config('pfp.staff_original', p_request_id, true);
end
$$;

-- Closes an intake at its file step once every paper page is filed or
-- shredded and no request it brought waits on its checks: discarded when
-- it brought no paper of a request, missing_page while a request it
-- brought has not ended, else completed. The claim goes with it. Answers
-- the state, or null when it stays open.
create or replace function app_intake_close_if_done(p_intake_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_state text;
begin
  select * into v_intake from intakes where id = p_intake_id for update;
  if v_intake.closed_at is not null or v_intake.state <> 'split' or app_intake_next_step(v_intake.id) is distinct from 'file'
    or exists (select 1 from app_intake_paper_pages(v_intake.id) p where p.disposed_at is null) then
    return null;
  end if;
  v_state := case
    when not exists (select 1 from app_intake_paper_pages(v_intake.id)) then 'discarded'
    when exists (select 1 from app_intake_paper_pages(v_intake.id) p join requests r on r.id = p.request_id where not app_request_ended(r)) then 'missing_page'
    else 'completed'
  end;
  update intakes set state = v_state, closed_at = app_now(), assigned_to = null, assigned_at = null where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_INTAKE_CLOSED', 'intake', v_intake.id, null, null, jsonb_build_object('state', v_state));
  return v_state;
end
$$;

-- The sheet at an intake's file step: each request whose
-- paper this intake brought, with its disposition, whether its pages are
-- still to be filed or shredded, its sleeve if already filed, and whether
-- it may be shredded now. IDs and codes only.
create or replace function staff_file_sheet(p_intake_id text)
returns table (request_id text, status text, disposition text, legal_hold boolean, to_dispose boolean, sleeve text, original_status text, may_shred boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('staff');
  v_intake := app_intake_claimed(p_intake_id);
  perform app_intake_require_step(v_intake, 'file');
  return query
    select r.id, r.status, r.disposition, r.legal_hold, d.pending, o.sleeve, o.status,
      case when o.status in ('destroyed', 'released') then not r.legal_hold else app_original_shred_reason(r, o.hold_until, o.release_status) is not null end
    from (select p.request_id as id, bool_or(p.disposed_at is null) as pending from app_intake_paper_pages(v_intake.id) p group by p.request_id) d
    join requests r on r.id = d.id
    left join originals o on o.request_id = r.id and o.account_id = r.account_id and o.mode = r.mode
      and (o.status = 'held' or app_intake_superseded(v_intake.id, r.id))
    order by r.id;
end
$$;

-- The request at an intake's file step whose paper this intake brought
-- and nobody has filed or shredded yet, locked.
create or replace function app_intake_paper_request(p_intake intakes, p_request_id text) returns requests
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  perform app_intake_require_step(p_intake, 'file');
  if not exists (select 1 from app_intake_paper_pages(p_intake.id) p where p.request_id = p_request_id and p.disposed_at is null) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  select * into v_request from requests r where r.id = p_request_id for update;
  return v_request;
end
$$;

-- The original an intake's paper joins, locked. One already shredded or
-- released is replaced by the paper of the envelope that now decides the
-- request, so its row goes (the custody log keeps what happened to it) and
-- there is none yet; an older envelope still sees it.
create or replace function app_intake_original(p_intake intakes, p_request requests) returns originals
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_original originals;
begin
  select * into v_original from originals o where o.request_id = p_request.id for update;
  if v_original.status in ('destroyed', 'released') and not app_intake_superseded(p_intake.id, p_request.id) then
    delete from originals o where o.request_id = p_request.id;
    return null;
  end if;
  return v_original;
end
$$;

-- File in sleeve: the paper this intake brought of one request goes into
-- the sleeve (the sleeve it is already in, for a request filed before).
-- New paper after an earlier original was shredded or released is a new
-- original (app_intake_original).
-- A hold is held until received_at plus hold_days. Allowed for a frozen
-- account's paper. Answers what the Worker does next: whether this filed
-- the original for its hold (original.disposed), whether the request
-- closed, its hold_until (for the deadline marker), the frozen account's
-- receipt time (for its 90-day marker), and the intake's state if it
-- closed.
create or replace function staff_original_file(p_intake_id text, p_request_id text, p_sleeve text)
returns table (filed_for_hold boolean, closed boolean, hold_until timestamptz, frozen_received_at timestamptz, intake_state text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff');
  v_intake intakes;
  v_request requests;
  v_existing originals;
  v_hold_until timestamptz;
begin
  v_intake := app_intake_claimed(p_intake_id);
  v_request := app_intake_paper_request(v_intake, p_request_id);
  if p_sleeve is null or p_sleeve !~ '^[A-Za-z0-9-]{1,32}$' then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  v_existing := app_intake_original(v_intake, v_request);
  if v_existing.request_id is not null and v_existing.status <> 'held' then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  v_hold_until := case when v_request.disposition = 'hold'
    then coalesce(v_existing.hold_until, coalesce(v_request.received_at, app_now()) + make_interval(days => v_request.hold_days)) end;
  insert into originals (request_id, account_id, mode, status, sleeve, hold_until, filed_at, filed_by, updated_at)
  values (v_request.id, v_request.account_id, v_request.mode, 'held', p_sleeve, v_hold_until, app_now(), v_staff, app_now())
  on conflict (request_id) do update set sleeve = excluded.sleeve, updated_at = excluded.updated_at;
  -- The intake may close below, taking the claim's binding with it.
  perform app_original_bind(v_request.id, v_staff);
  update intake_pages p set disposed_at = app_now()
  where p.intake_id = v_intake.id and p.request_id = v_request.id and not p.test_page and not p.duplicate and p.disposed_at is null;
  perform app_custody_append_request(v_request, 'original.filed', jsonb_strip_nulls(jsonb_build_object(
    'intake_id', v_intake.id, 'sleeve', p_sleeve,
    'hold_until', to_char(v_hold_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))));
  filed_for_hold := v_existing.request_id is null and v_request.disposition = 'hold';
  closed := app_request_close_if_done(v_request.id);
  hold_until := v_hold_until;
  frozen_received_at := case when app_account_frozen(v_request.account_id) then coalesce(v_request.received_at, app_now()) end;
  intake_state := app_intake_close_if_done(v_intake.id);
  return next;
end
$$;

-- Shred at the file step: the paper this intake brought of one request
-- (and any of it already in a sleeve) goes into the shredder, when the
-- shred list would allow it. Paper left in an older envelope, once the
-- original itself was shredded or released, is logged as shredded pages.
-- Answers whether the original was disposed now, whether the request closed
-- and the intake's state if it closed.
create or replace function staff_original_shred_at_intake(p_intake_id text, p_request_id text)
returns table (disposed boolean, closed boolean, intake_state text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff');
  v_intake intakes;
  v_request requests;
  v_existing originals;
begin
  v_intake := app_intake_claimed(p_intake_id);
  v_request := app_intake_paper_request(v_intake, p_request_id);
  v_existing := app_intake_original(v_intake, v_request);
  disposed := v_existing.request_id is null or v_existing.status = 'held';
  if v_request.legal_hold
    or (disposed and app_original_shred_reason(v_request, v_existing.hold_until, v_existing.release_status) is null) then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  if disposed then
    insert into originals (request_id, account_id, mode, status, filed_at, filed_by, destroyed_at, destroyed_by, updated_at)
    values (v_request.id, v_request.account_id, v_request.mode, 'destroyed', app_now(), v_staff, app_now(), v_staff, app_now())
    on conflict (request_id) do update set status = 'destroyed', destroyed_at = excluded.destroyed_at, destroyed_by = excluded.destroyed_by,
      updated_at = excluded.updated_at;
  end if;
  perform app_original_bind(v_request.id, v_staff);
  update intake_pages p set disposed_at = app_now()
  where p.intake_id = v_intake.id and p.request_id = v_request.id and not p.test_page and not p.duplicate and p.disposed_at is null;
  if disposed then
    perform app_custody_append_request(v_request, 'original.destroyed', jsonb_strip_nulls(jsonb_build_object(
      'intake_id', v_intake.id, 'sleeve', v_existing.sleeve)));
  else
    perform app_custody_append_request(v_request, 'page.shredded', jsonb_build_object('intake_id', v_intake.id, 'reason', 'superseded'));
  end if;
  closed := app_request_close_if_done(v_request.id);
  intake_state := app_intake_close_if_done(v_intake.id);
  return next;
end
$$;

-- The shred list, computed when the screen opens: held originals due for
-- shredding, test pages and duplicates, and unmatched envelopes 90 days
-- old. Nothing under legal hold. IDs, sleeves, reasons and due times only.
create or replace function staff_shred_list()
returns table (kind text, reason text, request_id text, intake_id text, scan_page integer, sleeve text, due timestamptz)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('staff');
  return query
    select * from (
      select 'original'::text, d.reason, d.request_id, null::text, null::integer, d.sleeve, app_original_shred_due(d.request, d.reason, d.hold_until)
      from (
        select r as request, r.id as request_id, o.sleeve, o.hold_until, app_original_shred_reason(r, o.hold_until, o.release_status) as reason
        from originals o join requests r on r.id = o.request_id and r.account_id = o.account_id and r.mode = o.mode
        where o.status = 'held'
      ) d
      where d.reason is not null
      union all
      select 'page'::text, case when p.test_page then 'test_page' else 'duplicate' end, p.request_id, p.intake_id, p.scan_page, null::text, p.shred_due
      from intake_pages p join requests r on r.id = p.request_id
      where p.shred_due is not null and p.disposed_at is null and not r.legal_hold
      union all
      select 'unmatched'::text, 'unmatched', null::text, i.id, null::integer, null::text, i.created_at + interval '90 days'
      from intakes i where i.state = 'unmatched' and i.closed_at is null and i.created_at <= app_now() - interval '90 days'
    ) l (kind, reason, request_id, intake_id, scan_page, sleeve, due)
    order by l.due, l.kind, l.request_id, l.intake_id, l.scan_page
    limit 200;
end
$$;

-- Shreds a held original the shred list names, and binds its request
-- for the event, charges and receipt that follow. Answers whether the
-- request closed.
create or replace function staff_original_shred(p_request_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff');
  v_request requests;
  v_original originals;
  v_reason text;
begin
  select * into v_request from requests r where r.id = p_request_id for update;
  select * into v_original from originals o where o.request_id = v_request.id for update;
  if v_original.request_id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  v_reason := app_original_shred_reason(v_request, v_original.hold_until, v_original.release_status);
  if v_original.status <> 'held' or v_reason is null then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  update originals set status = 'destroyed', destroyed_at = app_now(), destroyed_by = v_staff, updated_at = app_now()
  where request_id = v_request.id;
  perform app_original_bind(v_request.id, v_staff);
  perform app_custody_append_request(v_request, 'original.destroyed', jsonb_build_object(
    'reason', v_reason, 'sleeve', v_original.sleeve));
  return app_request_close_if_done(v_request.id);
end
$$;

-- Shreds a test page or a duplicate the shred list names, logged on its
-- request's chain. Answers the request, and whether it was bound
-- through its original (so a receipt it has gets its addendum).
create or replace function staff_page_shred(p_intake_id text, p_scan_page integer)
returns table (request_id text, bound boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff');
  v_page intake_pages;
  v_request requests;
begin
  select * into v_page from intake_pages p where p.intake_id = p_intake_id and p.scan_page = p_scan_page for update;
  select * into v_request from requests r where r.id = v_page.request_id for update;
  if v_page.intake_id is null or v_page.shred_due is null or v_page.disposed_at is not null or v_request.legal_hold then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  update intake_pages p set disposed_at = app_now() where p.intake_id = v_page.intake_id and p.scan_page = v_page.scan_page;
  perform app_custody_append_request(v_request, 'page.shredded', jsonb_build_object(
    'intake_id', v_page.intake_id, 'scan_page', v_page.scan_page, 'page', v_page.page,
    'reason', case when v_page.test_page then 'test_page' else 'duplicate' end));
  request_id := v_request.id;
  bound := exists (select 1 from originals o where o.request_id = v_request.id);
  if bound then
    perform app_original_bind(v_request.id, v_staff);
  end if;
  return next;
end
$$;

-- Shreds an unmatched envelope's paper 90 days after it arrived, logged
-- in the audit log. The intake closes as discarded; its upload goes
-- by the retention pass.
create or replace function staff_unmatched_shred(p_intake_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff');
  v_intake intakes;
begin
  select * into v_intake from intakes i where i.id = p_intake_id for update;
  if v_intake.id is null or v_intake.state <> 'unmatched' or v_intake.closed_at is not null or v_intake.created_at > app_now() - interval '90 days' then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  update intakes set state = 'discarded', closed_at = app_now(), assigned_to = null, assigned_at = null where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_INTAKE_CLOSED', 'intake', v_intake.id, null, null, jsonb_build_object('state', 'discarded'));
end
$$;

-- Releases account users confirmed, waiting to be mailed, oldest first.
-- One under legal hold is listed for an admin only.
create or replace function staff_release_list()
returns table (request_id text, release_id text, sleeve text, legal_hold boolean, confirmed_at timestamptz)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff', 'admin');
begin
  return query
    select o.request_id, o.release_id, o.sleeve, r.legal_hold, o.release_confirmed_at
    from originals o join requests r on r.id = o.request_id and r.account_id = o.account_id and r.mode = o.mode
    where o.status = 'held' and o.release_status = 'confirmed' and (not r.legal_hold or app_staff_has_role(v_staff, 'admin'))
    order by o.release_confirmed_at, o.request_id
    limit 200;
end
$$;

-- The confirmed release of a held original, locked: any staff member's, or
-- only an admin's under legal hold.
create or replace function app_release_confirmed(p_request_id text, p_staff_id text) returns requests
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  select * into v_request from requests r where r.id = p_request_id for update;
  perform 1 from originals o where o.request_id = v_request.id and o.status = 'held' and o.release_status = 'confirmed' for update;
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if v_request.legal_hold and not app_staff_has_role(p_staff_id, 'admin') then
    perform app_raise('ERR_STAFF_ROLE_REQUIRED');
  end if;
  return v_request;
end
$$;

-- The sealed address of a confirmed release, for the label, with the
-- request's key to open it under. Audited.
create or replace function staff_release_address(p_request_id text)
returns table (account_id text, mode text, data_key_wrapped text, key_version integer, address_sealed text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff', 'admin');
  v_request requests;
begin
  v_request := app_release_confirmed(p_request_id, v_staff);
  perform app_audit('AUDIT_STAFF_RELEASE_ADDRESS_VIEWED', 'signature_request', v_request.id, v_request.account_id, v_request.mode, '{}'::jsonb);
  return query select v_request.account_id, v_request.mode, v_request.data_key_wrapped, v_request.key_version, o.release_address_sealed
    from originals o where o.request_id = v_request.id;
end
$$;

-- The release mailed by USPS Priority Mail with its tracking number: the
-- custody chain ends with original.released, and the address is due for
-- deletion 90 days later. Binds the request for what follows; answers
-- that due time.
create or replace function staff_release_mail(p_request_id text, p_tracking_number text) returns timestamptz
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('staff', 'admin');
  v_request requests;
  v_original originals;
  v_due timestamptz := app_now() + interval '90 days';
begin
  v_request := app_release_confirmed(p_request_id, v_staff);
  if p_tracking_number is null or p_tracking_number !~ '^[A-Za-z0-9]{8,40}$' then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  update originals set status = 'released', release_status = 'mailed', released_at = app_now(), released_by = v_staff,
    tracking_number = p_tracking_number, release_address_delete_due = v_due, updated_at = app_now()
  where request_id = v_request.id
  returning * into v_original;
  perform app_original_bind(v_request.id, v_staff);
  perform app_custody_append_request(v_request, 'original.released', jsonb_build_object(
    'release_id', v_original.release_id, 'sleeve', v_original.sleeve, 'tracking_number', p_tracking_number, 'carrier', 'usps'));
  perform app_request_close_if_done(v_request.id);
  return v_due;
end
$$;

-- The calling key's or session's own request, locked, with its original.
create or replace function app_caller_original(p_request_id text) returns originals
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_original originals;
begin
  perform 1 from requests r where r.id = p_request_id and r.account_id = app_current_account_id() and r.mode = app_current_mode() for update;
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  select * into v_original from originals o where o.request_id = p_request_id for update;
  return v_original;
end
$$;

-- extend_original: moves a held original's hold_until later by p_days,
-- before it passes, for a closed request with a hold. The whole hold, from
-- receipt, stays within 2555 days. Answers the new and the old hold_until.
create or replace function original_extend(p_request_id text, p_days integer)
returns table (hold_until timestamptz, previous timestamptz)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_original originals := app_caller_original(p_request_id);
  v_request requests;
  v_until timestamptz;
begin
  select * into v_request from requests r where r.id = p_request_id;
  if v_original.request_id is null or v_original.status <> 'held' or v_original.hold_until is null or v_request.closed_at is null then
    perform app_raise('ERR_ORIGINAL_NOT_HELD');
  end if;
  if v_original.hold_until <= app_now() then
    perform app_raise('ERR_HOLD_ENDED');
  end if;
  v_until := v_original.hold_until + make_interval(days => p_days);
  if p_days not between 30 and 2555 or v_until > coalesce(v_request.received_at, v_original.filed_at) + interval '2555 days' then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  update originals o set hold_until = v_until, updated_at = app_now() where o.request_id = v_original.request_id;
  perform app_custody_append_request(v_request, 'original.extended', jsonb_build_object(
    'hold_until', to_char(v_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'previous', to_char(v_original.hold_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'days', p_days));
  return query select v_until, v_original.hold_until;
end
$$;

-- release_original: a pending release of a held original of a closed
-- request to the sealed address, until the account user confirms it.
-- One release per original; a pending one is replaced.
create or replace function original_release_create(p_request_id text, p_release_id text, p_address_sealed text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_original originals := app_caller_original(p_request_id);
  v_request requests;
begin
  select * into v_request from requests r where r.id = p_request_id;
  if v_original.request_id is null or v_original.status <> 'held' or v_request.closed_at is null then
    perform app_raise('ERR_ORIGINAL_NOT_HELD');
  end if;
  if v_original.release_status in ('confirmed', 'mailed') then
    perform app_raise('ERR_ORIGINAL_RELEASE_EXISTS');
  end if;
  if p_release_id !~ '^rel_[A-Za-z0-9]{14,32}$' or p_address_sealed is null then
    perform app_raise('ERR_INTERNAL');
  end if;
  update originals o set release_id = p_release_id, release_status = 'pending', release_address_sealed = p_address_sealed,
    release_requested_at = app_now(), updated_at = app_now()
  where o.request_id = v_original.request_id;
  perform app_custody_append_request(v_request, 'original.release_requested', jsonb_build_object('release_id', p_release_id));
end
$$;

-- The account user's confirmation of a pending release, within 10
-- minutes of a step-up of the session (password, or the authenticator
-- code with MFA on). Answers the request.
create or replace function original_release_confirm(p_release_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request_id text;
  v_original originals;
  v_request requests;
begin
  select o.request_id into v_request_id from originals o
  where o.release_id = p_release_id and o.account_id = app_current_account_id() and o.mode = app_current_mode();
  if v_request_id is null or app_current_session_id() is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform require_step_up(interval '10 minutes');
  v_original := app_caller_original(v_request_id);
  if v_original.release_id is distinct from p_release_id or v_original.release_status <> 'pending' or v_original.status <> 'held' then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  select * into v_request from requests r where r.id = v_request_id;
  update originals o set release_status = 'confirmed', release_confirmed_at = app_now(), updated_at = app_now() where o.request_id = v_request_id;
  perform app_custody_append_request(v_request, 'original.release_confirmed', jsonb_build_object('release_id', p_release_id));
  return v_request_id;
end
$$;

-- The sealed address of a pending release, for the account user to read
-- before confirming it: a session of the release's account and mode, never
-- a key. Audited.
create or replace function original_release_address(p_release_id text)
returns table (request_id text, address_sealed text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_original originals;
begin
  select * into v_original from originals o
  where o.release_id = p_release_id and o.account_id = app_current_account_id() and o.mode = app_current_mode();
  if v_original.request_id is null or app_current_session_id() is null
    or v_original.release_status <> 'pending' or v_original.release_address_sealed is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform app_audit('AUDIT_RELEASE_ADDRESS_VIEWED', 'signature_request', v_original.request_id, v_original.account_id, v_original.mode, '{}'::jsonb);
  return query select v_original.request_id, v_original.release_address_sealed;
end
$$;

-- A test request reaching completed through the test helper: it has no
-- paper, so it is closed at once.
create or replace function request_close_without_paper(p_request_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update requests r set closed_at = app_now()
  where r.id = p_request_id and r.account_id = app_current_account_id() and r.mode = app_current_mode()
    and r.mode = 'test' and r.status = 'completed' and r.closed_at is null;
end
$$;

-- Closes, after a correction completed it, a request whose paper already
-- has its disposition (the bound request of the caller's claim).
create or replace function staff_request_close_if_done(p_request_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('staff');
  if p_request_id is distinct from app_current_staff_request_id() then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  return app_request_close_if_done(p_request_id);
end
$$;

grant execute on function staff_file_sheet(text), staff_original_file(text, text, text), staff_original_shred_at_intake(text, text),
  staff_shred_list(), staff_original_shred(text), staff_page_shred(text, integer), staff_unmatched_shred(text),
  staff_release_list(), staff_release_address(text), staff_release_mail(text, text), staff_request_close_if_done(text) to pfp_staff;
grant execute on function original_extend(text, integer), original_release_create(text, text, text), original_release_confirm(text),
  original_release_address(text), request_close_without_paper(text) to pfp_app;

-- The roles that write a request's event snapshot read the one bound
-- request's original (pfp_app reads its own, account-policies.sql). The
-- release address is never read outside the functions above.
grant select (request_id, account_id, mode, status, sleeve, hold_until, filed_at, release_id, release_status, release_confirmed_at, released_at,
  tracking_number) on originals to pfp_app, pfp_staff, pfp_deadlines, pfp_provider;
create policy staff_request on originals for select to pfp_staff using (request_id = app_current_staff_request_id());
create policy deadline_request on originals for select to pfp_deadlines using (request_id = app_current_deadline_request_id());
create policy provider_request on originals for select to pfp_provider using (request_id = app_current_provider_request_id());

-- Withdraws a release the account user never confirmed, and with it the
-- sealed address: when the request's documents go (90 days after its end)
-- and when its data is deleted. A confirmed release keeps its address
-- until it is mailed, then 90 days (retention_release_addresses_delete).
create or replace function app_original_withdraw_pending_release(p_request_id text) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  update originals set release_id = null, release_status = null, release_address_sealed = null, release_requested_at = null, updated_at = app_now()
  where request_id = p_request_id and release_status = 'pending'
$$;
