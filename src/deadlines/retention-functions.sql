-- Retention: what the deadlines Worker's hourly pass deletes, and when
-- (the product's retention table). Each class lists what is due through a
-- retention_* function, as pfp_deadlines, and deadline_next_due names its
-- earliest remaining due time, so the pass renews its marker. Rows under
-- legal hold are never due. Stored objects follow delete_data's two steps:
-- the database forgets an object key only after the Worker removed the
-- object, so a failed removal is tried again on the next pass.
-- The custody chain, the audit log and the ledger are append-only to every
-- other role: pfp_purge deletes their rows past 7 years, through the
-- policies at the end of this file.

-- When a request ended: its outcome, its cancel or its expiry. Null while
-- it is open.
create or replace function app_request_ended_at(p_request requests) returns timestamptz
language sql immutable set search_path = public, pg_temp as $$
  select case p_request.status
    when 'completed' then p_request.completed_at
    when 'canceled' then p_request.canceled_at
    when 'expired' then p_request.expires_at
  end
$$;

-- The signer's name and address and the caller's PDFs: 90 days after the
-- end, 30 in test mode.
create or replace function app_request_documents_due(p_request requests) returns timestamptz
language sql immutable set search_path = public, pg_temp as $$
  select app_request_ended_at(p_request) + case when p_request.mode = 'test' then interval '30 days' else interval '90 days' end
  where p_request.documents_deleted_at is null and p_request.data_deleted_at is null and not p_request.legal_hold
$$;

-- The scans: scan_retention_days after the end, 30 days in test mode.
create or replace function app_request_scans_due(p_request requests) returns timestamptz
language sql immutable set search_path = public, pg_temp as $$
  select app_request_ended_at(p_request) + case when p_request.mode = 'test' then interval '30 days' else make_interval(days => p_request.scan_retention_days) end
  where p_request.scans_deleted_at is null and p_request.data_deleted_at is null and not p_request.legal_hold
$$;

-- Whether a request is still open or its paper is still held: what a
-- frozen account's destroy path reaches.
create or replace function app_request_destroyable(p_request requests) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app_request_ended_at(p_request) is null
    or exists (select 1 from originals o where o.request_id = p_request.id and o.status = 'held')
$$;

-- Every part of a request at once, when its account closed: at the close
-- for a request that had ended, at its end for one still in flight.
create or replace function app_request_close_due(p_request requests) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(a.closed_at, app_request_ended_at(p_request)) from accounts a
  where a.id = p_request.account_id and a.closed_at is not null and app_request_ended_at(p_request) is not null
$$;

-- The destroy path of an account that lost a dispute: 30 days after the
-- loss, while the lost freeze stands, unless the account is still frozen
-- for another reason (an open dispute or a staff suspension, which has its
-- own path).
create or replace function app_request_lost_dispute_due(p_request requests) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select min(f.lost_at) + interval '30 days' from account_freezes f
  where f.account_id = p_request.account_id and f.lost_at is not null and f.cleared_at is null and app_request_destroyable(p_request)
    and not exists (select 1 from account_freezes g where g.account_id = p_request.account_id and g.lost_at is null and g.cleared_at is null)
$$;

-- The destroy path of a suspended account's paper: 90 days after it was
-- received, while the suspension stands.
create or replace function app_request_suspension_due(p_request requests) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select p_request.received_at + interval '90 days'
  where p_request.received_at is not null and app_request_destroyable(p_request)
    and exists (select 1 from account_freezes f where f.account_id = p_request.account_id and f.reason = 'staff_suspension' and f.cleared_at is null)
$$;

create or replace function app_request_shred_due(p_request requests) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select least(app_request_close_due(p_request), app_request_lost_dispute_due(p_request), app_request_suspension_due(p_request))
  where p_request.data_deleted_at is null and not p_request.legal_hold
$$;

-- Why the whole request's data goes now, or null when it does not.
create or replace function app_request_shred_reason(p_request requests) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_request.data_deleted_at is not null or p_request.legal_hold then null
    when app_request_close_due(p_request) <= app_now() then 'account_closed'
    when app_request_lost_dispute_due(p_request) <= app_now() then 'dispute_lost'
    when app_request_suspension_due(p_request) <= app_now() then 'account_suspended'
  end
$$;

-- The earliest time a part of the request is due, or now while objects
-- of its deleted parts are still stored.
create or replace function app_request_retention_due(p_request requests) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when coalesce(p_request.data_deleted_at, p_request.documents_deleted_at, p_request.scans_deleted_at) is not null
      and exists (select 1 from app_request_object_keys(p_request)) then app_now()
    else least(app_request_documents_due(p_request), app_request_scans_due(p_request), app_request_shred_due(p_request))
  end
$$;

create or replace function app_request_delete_documents(p_request requests) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update files f set data_key_wrapped = null, metadata_sealed = null, deleted_at = app_now()
  where f.id = p_request.file_id and f.account_id = p_request.account_id and f.mode = p_request.mode and f.deleted_at is null;
  update requests set
    signer_name_sealed = null, signer_address_sealed = null, name_hmac = null, address_hmac = null, signer_city = null, signer_state = null,
    signer_token_hmac = null, signer_link_hmac = null, pdf_token_hmac = null, documents_deleted_at = app_now()
  where id = p_request.id;
  perform app_original_withdraw_pending_release(p_request.id);
  perform app_custody_append_request(p_request, 'request.documents_deleted', '{}'::jsonb);
end
$$;

create or replace function app_request_delete_scans(p_request requests) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update files f set data_key_wrapped = null, metadata_sealed = null, deleted_at = app_now()
  where f.id in (select app_request_scan_file_ids(p_request)) and f.deleted_at is null;
  update requests set scans_deleted_at = app_now() where id = p_request.id;
  perform app_custody_append_request(p_request, 'request.scans_deleted', '{}'::jsonb);
end
$$;

-- Requests with a part due, earliest first.
create or replace function retention_request_due(p_limit integer) returns table (id text)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.id from (select r.id, app_request_retention_due(r) as due from requests r) d
  where d.due <= app_now()
  order by d.due, d.id
  limit greatest(p_limit, 0)
$$;

-- The earliest time a request's part falls due, for the marker a request
-- puts when it ends. Only for a request the caller may act on, as
-- custody_append checks.
create or replace function retention_request_next_due(p_request_id text) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select app_request_retention_due(r) from requests r
  where r.id = p_request_id and (
    (r.account_id = app_current_account_id() and r.mode = app_current_mode())
    or r.id = app_current_staff_request_id()
    or r.id = app_current_provider_request_id()
    or r.id = app_current_deadline_request_id())
$$;

-- A frozen account's open request on its destroy path is canceled first,
-- through the shared transition: this locks one that still is and binds
-- it for the transaction. False when it is not.
create or replace function retention_request_cancel_bind(p_request_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform 1 from requests r
  where r.id = p_request_id and r.status in ('awaiting_signer', 'requires_action') and app_request_shred_due(r) <= app_now()
  for update;
  if not found then
    return false;
  end if;
  perform set_config('pfp.deadline_request', p_request_id, true);
  return true;
end
$$;

-- Deletes the request's parts that are due, binds it (so its receipt can
-- take an addendum for the entries this appends), and answers the object
-- keys of its deleted parts still stored. A whole request on a destroy
-- path waits for its cancel while it can still be canceled.
create or replace function retention_request_apply(p_request_id text) returns table (object_key text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests := app_request_lock_for_delete(p_request_id);
  v_reason text;
begin
  if v_request.id is null then
    return;
  end if;
  perform set_config('pfp.deadline_request', v_request.id, true);
  v_reason := app_request_shred_reason(v_request);
  if v_reason is not null and v_request.status not in ('awaiting_signer', 'requires_action') then
    perform app_request_shred_data(v_request, v_reason);
  elsif v_reason is null then
    if app_request_documents_due(v_request) <= app_now() then
      perform app_request_delete_documents(v_request);
    end if;
    if app_request_scans_due(v_request) <= app_now() then
      perform app_request_delete_scans(v_request);
    end if;
  end if;
  return query select app_request_object_keys(r) from requests r where r.id = v_request.id;
end
$$;

create or replace function retention_request_object_removed(p_request_id text, p_object_key text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  select * into v_request from requests where id = p_request_id for update;
  perform app_request_forget_object(v_request, p_object_key);
end
$$;

-- The addendum of a request the pass bound, after its deletion entries.
create or replace function deadline_receipt_addendum_payload(p_request_id text) returns table (mode text, seq integer, payload jsonb)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if p_request_id is distinct from app_current_deadline_request_id() then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  return query select * from receipt_addendum_payload(p_request_id);
end
$$;

create or replace function deadline_receipt_addendum_record(p_request_id text, p_seq integer, p_jws text, p_final_hash text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if p_request_id is distinct from app_current_deadline_request_id() then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform receipt_addendum_record(p_request_id, p_seq, p_jws, p_final_hash);
end
$$;

-- When an intake's envelope image (p_keep_image true) or return address
-- (false) is due: 90 days after the latest end among the requests of its
-- pages (test pages aside; the image of a request that keeps its envelope
-- image goes with the scans, 30 days for a test request, while its return
-- address stays on the 90-day clock), at once when any of their data was
-- deleted, and 90 days after arrival for an envelope that brought no page
-- of a request. An intake whose scan was never finished is held at most
-- 90 days after arrival too.
create or replace function app_intake_paper_due(p_intake intakes, p_keep_image boolean) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when exists (select 1 from intake_pages p join requests r on r.id = p.request_id where p.intake_id = p_intake.id and r.legal_hold) then null
    when p_intake.state = 'open' then p_intake.created_at + interval '90 days'
    when not exists (select 1 from intake_pages p where p.intake_id = p_intake.id and not p.test_page) then
      p_intake.created_at + interval '90 days'
    else least(
      (select min(r.data_deleted_at) from intake_pages p join requests r on r.id = p.request_id where p.intake_id = p_intake.id and not p.test_page),
      (select case when bool_and(app_request_ended_at(r) is not null) then max(app_request_ended_at(r) + case
          when r.mode = 'test' then interval '30 days'
          when r.keep_envelope_image and p_keep_image then make_interval(days => r.scan_retention_days)
          else interval '90 days' end) end
        from intake_pages p join requests r on r.id = p.request_id where p.intake_id = p_intake.id and not p.test_page))
  end
$$;

create or replace function app_intake_envelope_due(p_intake intakes) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select app_intake_paper_due(p_intake, true) where p_intake.envelope_object_key is not null
$$;

create or replace function app_intake_return_address_due(p_intake intakes) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select app_intake_paper_due(p_intake, false) where p_intake.return_address_sealed is not null
$$;

-- The upload: when its split (or a delete_data reaching it) set it due,
-- and 90 days after arrival for an envelope that matched no page. While
-- the intake is open its split deletes it, unless the scan is never
-- finished: then 90 days after arrival, as unmatched mail, unless a
-- request it matched is under legal hold.
create or replace function app_intake_upload_due(p_intake intakes) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_intake.sources = '[]'::jsonb then null
    when p_intake.state = 'open' then case when not exists (
        select 1 from intake_pages p join requests r on r.id = p.request_id where p.intake_id = p_intake.id and r.legal_hold
      ) then p_intake.created_at + interval '90 days' end
    when p_intake.upload_delete_due is not null then p_intake.upload_delete_due
    when not exists (select 1 from intake_pages p where p.intake_id = p_intake.id and not p.test_page) then p_intake.created_at + interval '90 days'
  end
$$;

create or replace function retention_intake_due(p_limit integer) returns table (id text)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.id from (select i.id, least(app_intake_envelope_due(i), app_intake_return_address_due(i), app_intake_upload_due(i)) as due from intakes i) d
  where d.due <= app_now()
  order by d.due, d.id
  limit greatest(p_limit, 0)
$$;

-- Removes the return address of an intake whose envelope is due, and
-- answers the keys of its objects due: the envelope image, the upload.
create or replace function retention_intake_apply(p_intake_id text) returns table (object_key text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_request requests;
  v_envelope boolean;
begin
  select * into v_intake from intakes where id = p_intake_id for update;
  if v_intake.id is null then
    return;
  end if;
  -- A scan never finished in 90 days follows the unmatched path: its
  -- matches (no split made a derived scan of them) and claim are dropped,
  -- and it leaves the work list. Each matched request's chain says so, as
  -- its earlier entries say a page of it was matched.
  if v_intake.state = 'open' and app_intake_upload_due(v_intake) <= app_now() then
    for v_request in select * from requests r
      where r.id in (select p.request_id from intake_pages p where p.intake_id = v_intake.id and p.request_id is not null)
      order by r.id for update
    loop
      perform set_config('pfp.deadline_request', v_request.id, true);
      perform app_custody_append_request(v_request, 'intake.match_dropped', jsonb_build_object('intake_id', v_intake.id));
    end loop;
    perform set_config('pfp.deadline_request', '', true);
    delete from intake_pages where intake_id = v_intake.id;
    if v_intake.assigned_to is not null then
      perform app_audit('AUDIT_STAFF_INTAKE_RELEASED', 'intake', v_intake.id, null, null, jsonb_build_object('holder', v_intake.assigned_to));
    end if;
    update intakes set state = 'unmatched', assigned_to = null, assigned_at = null where id = v_intake.id returning * into v_intake;
  end if;
  v_envelope := app_intake_envelope_due(v_intake) <= app_now();
  if app_intake_return_address_due(v_intake) <= app_now() then
    update intakes set return_address_sealed = null where id = v_intake.id;
  end if;
  if v_envelope and v_intake.envelope_object_key is not null then
    object_key := v_intake.envelope_object_key;
    return next;
  end if;
  if app_intake_upload_due(v_intake) <= app_now() then
    return query select s->>'object_key' from jsonb_array_elements(v_intake.sources) s;
  end if;
end
$$;

-- Forgets one removed object of an intake. With neither the envelope nor
-- the upload left, the intake's key goes too.
create or replace function retention_intake_object_removed(p_intake_id text, p_object_key text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  select * into v_intake from intakes where id = p_intake_id for update;
  if v_intake.id is null then
    return;
  end if;
  if v_intake.envelope_object_key = p_object_key and app_intake_envelope_due(v_intake) <= app_now() then
    update intakes set envelope_object_key = null where id = v_intake.id;
  end if;
  if app_intake_upload_due(v_intake) <= app_now() then
    update intakes set sources = coalesce((select jsonb_agg(s) from jsonb_array_elements(v_intake.sources) s where s->>'object_key' <> p_object_key), '[]'::jsonb)
    where id = v_intake.id;
    update intakes set upload_delete_due = null where id = v_intake.id and sources = '[]'::jsonb;
  end if;
  update intakes set data_key_wrapped = null where id = v_intake.id and envelope_object_key is null and sources = '[]'::jsonb;
end
$$;

-- A filed hold whose hold_until has passed, not yet logged as ended. The
-- custodian's shred list shows it from then.
create or replace function app_original_hold_expiry_due(p_original originals) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select p_original.hold_until where p_original.status = 'held' and p_original.hold_until is not null
    and not exists (select 1 from requests r where r.id = p_original.request_id and r.legal_hold)
    and not exists (select 1 from custody_events c where c.chain = 'request:' || p_original.request_id and c.type = 'original.hold_expired')
$$;

create or replace function retention_hold_expiry_due(p_limit integer) returns table (id text)
language sql stable security definer set search_path = public, pg_temp as $$
  select o.request_id from originals o
  where app_original_hold_expiry_due(o) <= app_now()
  order by o.hold_until, o.request_id
  limit greatest(p_limit, 0)
$$;

-- Logs the hold's end on the request's chain and binds the request for its
-- receipt's addendum. False when it is no longer due.
create or replace function retention_hold_expired(p_request_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
  v_original originals;
begin
  select * into v_request from requests where id = p_request_id for update;
  select * into v_original from originals where request_id = p_request_id for update;
  if v_original.request_id is null or not (app_original_hold_expiry_due(v_original) <= app_now()) then
    return false;
  end if;
  perform set_config('pfp.deadline_request', v_request.id, true);
  perform app_custody_append_request(v_request, 'original.hold_expired', jsonb_build_object(
    'hold_until', to_char(v_original.hold_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'sleeve', v_original.sleeve));
  return true;
end
$$;

-- The sealed address of a mailed release, 90 days after it was mailed.
create or replace function retention_release_addresses_delete(p_limit integer) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_count integer;
begin
  update originals o set release_address_sealed = null
  where o.request_id in (
    select d.request_id from originals d join requests r on r.id = d.request_id
    where d.release_address_sealed is not null and d.release_address_delete_due <= app_now() and not r.legal_hold
    order by d.release_address_delete_due limit greatest(p_limit, 0));
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- 30 days after an account closed: its users (email, password hash, MFA
-- secret, recovery codes, and with them their sessions and email tokens)
-- and its profile (website, use case, support contact). The business
-- name stays with the ledger for 7 years.
create or replace function app_account_user_data_due(p_account accounts) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select p_account.closed_at + interval '30 days'
  where p_account.closed_at is not null and (p_account.website is not null or p_account.use_case is not null or p_account.support_contact is not null
    or exists (select 1 from account_users u where u.account_id = p_account.id))
$$;

create or replace function retention_closed_accounts_delete(p_limit integer) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_account accounts;
  v_count integer := 0;
begin
  for v_account in
    select * from accounts a where app_account_user_data_due(a) <= app_now() order by a.closed_at, a.id limit greatest(p_limit, 0) for update
  loop
    delete from account_users u where u.account_id = v_account.id;
    update accounts set website = null, use_case = null, support_contact = null where id = v_account.id;
    perform app_audit('AUDIT_ACCOUNT_DATA_DELETED', 'account', v_account.id, v_account.id, null, '{}'::jsonb);
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

-- When the 7-year retention of a request ends: 7 years after it closed,
-- or after it was canceled or expired (those never close). A completed
-- request that never closed keeps its paper, and is never due. A request
-- whose original is still held is never due either: a hold (extensions
-- included) may run to received_at + 2555 days, past closed_at + 7 years,
-- and the request, its original and its chain must outlive the paper. Once
-- the original is shredded or released, the 7 years run from that
-- disposition when it is later than the close.
create or replace function app_request_seven_year_due(p_request requests) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(v.ended, v.disposed) + interval '7 years'
  from (select
      coalesce(p_request.closed_at, case when p_request.status in ('canceled', 'expired') then app_request_ended_at(p_request) end) as ended,
      (select coalesce(o.destroyed_at, o.released_at) from originals o where o.request_id = p_request.id) as disposed) v
  where v.ended is not null and not p_request.legal_hold
    and not exists (select 1 from originals o where o.request_id = p_request.id and o.status = 'held')
$$;

-- A top-up goes with the last ledger entry naming it.
create or replace function app_top_up_seven_year_due(p_top_up top_ups) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(p_top_up.created_at, (select max(l.created_at) from ledger_entries l where l.top_up_id = p_top_up.id)) + interval '7 years'
$$;

-- A closed account's row (its business name), its legal acceptances and
-- freezes go 7 years after the close, once every row kept for 7 years
-- with it has gone: never while a request of it is held or kept.
create or replace function app_account_seven_year_due(p_account accounts) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(p_account.closed_at + interval '7 years',
      (select max(l.created_at) + interval '7 years' from ledger_entries l where l.account_id = p_account.id),
      (select max(app_top_up_seven_year_due(t)) from top_ups t where t.account_id = p_account.id),
      (select max(app_request_seven_year_due(r)) from requests r where r.account_id = p_account.id),
      (select max(c.created_at) + interval '7 years' from custody_events c where c.account_id = p_account.id))
  where p_account.closed_at is not null
    and not exists (select 1 from requests r where r.account_id = p_account.id and app_request_seven_year_due(r) is null)
$$;

-- The rows of one request past its 7 years, children first. Its custody
-- chain is pfp_purge's, and its ledger entries go 7 years after each
-- entry.
create or replace function app_request_delete_rows(p_request requests) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_files text[] := array(select app_request_file_ids(p_request));
begin
  delete from webhook_deliveries d using events e where d.event_id = e.id and e.request_id = p_request.id;
  delete from event_outbox o using events e where o.event_id = e.id and e.request_id = p_request.id;
  delete from events e where e.request_id = p_request.id;
  delete from signature_fields s where s.request_id = p_request.id;
  delete from page_codes c where c.request_id = p_request.id;
  delete from metadata_index m where m.request_id = p_request.id;
  delete from outbound_events o where o.request_id = p_request.id;
  delete from postal_events s where s.request_id = p_request.id;
  delete from request_charges c where c.request_id = p_request.id;
  delete from attestations a where a.request_id = p_request.id;
  delete from originals o where o.request_id = p_request.id;
  delete from receipt_addenda a where a.request_id = p_request.id;
  delete from receipts r where r.request_id = p_request.id;
  delete from intake_pages p where p.request_id = p_request.id;
  delete from task_outbox t where t.task = 'send_letter' and t.subject_id = p_request.id;
  delete from idempotency_keys i where i.request_id in (p_request.id, p_request.file_id, p_request.result_scan_file_id);
  delete from requests r where r.id = p_request.id;
  delete from files f where f.id = any(v_files);
end
$$;

-- Every other row a closed account keeps, then the account row.
create or replace function app_account_delete_rows(p_account accounts) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  delete from webhook_deliveries d where d.account_id = p_account.id;
  delete from event_outbox o where o.account_id = p_account.id;
  delete from events e where e.account_id = p_account.id;
  delete from webhook_endpoints w where w.account_id = p_account.id;
  delete from task_outbox t where t.account_id = p_account.id;
  delete from account_exports x where x.account_id = p_account.id;
  delete from idempotency_keys i where i.account_id = p_account.id;
  delete from request_logs l where l.account_id = p_account.id;
  delete from files f where f.account_id = p_account.id;
  delete from embed_origins o where o.account_id = p_account.id;
  delete from api_keys k where k.account_id = p_account.id;
  delete from account_sessions s where s.account_id = p_account.id;
  delete from account_users u where u.account_id = p_account.id;
  delete from legal_acceptances l where l.account_id = p_account.id;
  delete from account_freezes f where f.account_id = p_account.id;
  delete from spend_counters c where c.account_id = p_account.id;
  delete from account_balances b where b.account_id = p_account.id;
  delete from accounts a where a.id = p_account.id;
end
$$;

-- The 7-year deletes that are not append-only: closed requests with their
-- child rows, top-ups, closed accounts, and a disabled staff member's
-- email (the ID stays for the audit log). Answers how many were deleted.
create or replace function retention_seven_year_delete(p_class text, p_limit integer) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
  v_account accounts;
  v_count integer := 0;
begin
  if p_class = 'requests_7y' then
    for v_request in
      select * from requests r where app_request_seven_year_due(r) <= app_now() order by app_request_seven_year_due(r), r.id limit greatest(p_limit, 0) for update
    loop
      perform app_request_delete_rows(v_request);
      v_count := v_count + 1;
    end loop;
  elsif p_class = 'top_ups_7y' then
    delete from top_ups t where t.id in (
      select d.id from top_ups d where app_top_up_seven_year_due(d) <= app_now()
        and not exists (select 1 from ledger_entries l where l.top_up_id = d.id)
      order by d.created_at limit greatest(p_limit, 0));
    get diagnostics v_count = row_count;
  elsif p_class = 'closed_accounts_7y' then
    for v_account in
      select * from accounts a where app_account_seven_year_due(a) <= app_now()
        and not exists (select 1 from requests r where r.account_id = a.id)
        and not exists (select 1 from ledger_entries l where l.account_id = a.id)
        and not exists (select 1 from top_ups t where t.account_id = a.id)
        and not exists (select 1 from custody_events c where c.account_id = a.id)
      order by a.closed_at limit greatest(p_limit, 0) for update
    loop
      perform app_account_delete_rows(v_account);
      perform app_audit('AUDIT_ACCOUNT_DATA_DELETED', 'account', v_account.id, null, null, jsonb_build_object('rows', 'account'));
      v_count := v_count + 1;
    end loop;
  elsif p_class = 'staff_emails_7y' then
    update staff s set email = null
    where s.id in (select d.id from staff d where d.email is not null and d.disabled_at + interval '7 years' <= app_now()
      order by d.disabled_at limit greatest(p_limit, 0));
    get diagnostics v_count = row_count;
  else
    perform app_raise('ERR_INTERNAL');
  end if;
  return v_count;
end
$$;

-- The fixed-window rows: request logs after 7 days, events (with their
-- outbox and delivery rows) after 30, idempotency keys at their expiry,
-- sessions 7 days after theirs, email tokens a day after theirs, provider
-- events after 90 days. Answers how many were deleted.
create or replace function retention_window_delete(p_class text, p_limit integer) returns integer
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_count integer := 0;
  v_events text[];
begin
  if p_class = 'request_logs' then
    delete from request_logs l where l.id in (
      select d.id from request_logs d where d.created_at + interval '7 days' <= app_now() order by d.created_at limit greatest(p_limit, 0));
  elsif p_class = 'events' then
    v_events := array(select e.id from events e where app_event_retention_due(e) <= app_now() order by e.created_at limit greatest(p_limit, 0));
    delete from webhook_deliveries d where d.event_id = any(v_events);
    delete from event_outbox o where o.event_id = any(v_events);
    delete from events e where e.id = any(v_events);
  elsif p_class = 'idempotency_keys' then
    delete from idempotency_keys i where i.id in (
      select d.id from idempotency_keys d where d.expires_at <= app_now() order by d.expires_at limit greatest(p_limit, 0));
  elsif p_class = 'sessions' then
    delete from account_sessions s where s.id in (
      select d.id from account_sessions d where d.expires_at + interval '7 days' <= app_now() order by d.expires_at limit greatest(p_limit, 0));
  elsif p_class = 'email_tokens' then
    delete from auth_email_tokens t where t.id in (
      select d.id from auth_email_tokens d where d.expires_at + interval '1 day' <= app_now() order by d.expires_at limit greatest(p_limit, 0));
  elsif p_class = 'provider_events' then
    delete from provider_events p where (p.provider, p.event_id) in (
      select d.provider, d.event_id from provider_events d where d.received_at + interval '90 days' <= app_now() order by d.received_at limit greatest(p_limit, 0));
  else
    perform app_raise('ERR_INTERNAL');
  end if;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- An event goes 30 days after it was recorded, unless its request is on
-- legal hold.
create or replace function app_event_retention_due(p_event events) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select p_event.created_at + interval '30 days'
  where p_event.request_id is null or not exists (select 1 from requests r where r.id = p_event.request_id and r.legal_hold)
$$;

-- What pfp_purge may delete. A request's custody chain goes whole with
-- the request, 7 years after it closed or ended (or once the request row
-- is gone); a chain of its own (pickups) row by row after 7 years.
create or replace function app_custody_purge_due(p_request_id text, p_created_at timestamptz) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_request_id is null then p_created_at + interval '7 years'
    when not exists (select 1 from requests r where r.id = p_request_id) then p_created_at
    else (select app_request_seven_year_due(r) from requests r where r.id = p_request_id)
  end
$$;

-- A ledger entry 7 years after it was written, unless its request is on
-- legal hold.
create or replace function app_ledger_purge_due(p_request_id text, p_created_at timestamptz) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select p_created_at + interval '7 years'
  where p_request_id is null or not exists (select 1 from requests r where r.id = p_request_id and r.legal_hold)
$$;

-- The earliest due time of each retention class, for deadline_next_due.
create or replace function app_retention_next_due(p_class text) returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  return case p_class
    when 'request_retention' then (select min(app_request_retention_due(r)) from requests r)
    when 'intake_retention' then (select min(least(app_intake_envelope_due(i), app_intake_return_address_due(i), app_intake_upload_due(i))) from intakes i)
    when 'hold_expiry' then (select min(app_original_hold_expiry_due(o)) from originals o)
    when 'release_addresses' then (select min(o.release_address_delete_due) from originals o join requests r on r.id = o.request_id
      where o.release_address_sealed is not null and not r.legal_hold)
    when 'closed_account_users' then (select min(app_account_user_data_due(a)) from accounts a)
    when 'request_logs' then (select min(l.created_at) + interval '7 days' from request_logs l)
    when 'events' then (select min(app_event_retention_due(e)) from events e)
    when 'idempotency_keys' then (select min(i.expires_at) from idempotency_keys i)
    when 'sessions' then (select min(s.expires_at) + interval '7 days' from account_sessions s)
    when 'email_tokens' then (select min(t.expires_at) + interval '1 day' from auth_email_tokens t)
    when 'provider_events' then (select min(p.received_at) + interval '90 days' from provider_events p)
    when 'purge_custody' then (select min(app_custody_purge_due(c.request_id, c.created_at)) from custody_events c)
    when 'purge_audit' then (select min(a.at) + interval '7 years' from audit_events a)
    when 'purge_ledger' then (select min(app_ledger_purge_due(l.request_id, l.created_at)) from ledger_entries l)
    when 'requests_7y' then (select min(app_request_seven_year_due(r)) from requests r)
    when 'top_ups_7y' then (select min(app_top_up_seven_year_due(t)) from top_ups t)
    when 'closed_accounts_7y' then (select min(app_account_seven_year_due(a)) from accounts a)
    when 'staff_emails_7y' then (select min(s.disabled_at) + interval '7 years' from staff s where s.email is not null)
    when 'account_exports' then (select min(x.delete_due) from account_exports x where x.deleted_at is null)
  end;
end
$$;

-- Account exports, a day after each was created: the stored object is
-- removed by the Worker first, then the row forgets it.
create or replace function retention_export_due(p_limit integer) returns table (id text, object_key text)
language sql stable security definer set search_path = public, pg_temp as $$
  select x.id, x.object_key from account_exports x
  where x.deleted_at is null and x.delete_due <= app_now()
  order by x.delete_due, x.id
  limit greatest(p_limit, 0)
$$;

create or replace function retention_export_object(p_id text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select x.object_key from account_exports x where x.id = p_id and x.deleted_at is null and x.delete_due <= app_now()
$$;

create or replace function retention_export_removed(p_id text) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  update account_exports set deleted_at = app_now() where id = p_id and deleted_at is null and delete_due <= app_now()
$$;

grant execute on function retention_export_due(integer), retention_export_object(text), retention_export_removed(text) to pfp_deadlines;
grant execute on function retention_request_due(integer), retention_request_cancel_bind(text), retention_request_apply(text),
  retention_request_object_removed(text, text), deadline_receipt_addendum_payload(text), deadline_receipt_addendum_record(text, integer, text, text),
  retention_intake_due(integer), retention_intake_apply(text), retention_intake_object_removed(text, text),
  retention_hold_expiry_due(integer), retention_hold_expired(text), retention_release_addresses_delete(integer),
  retention_closed_accounts_delete(integer), retention_seven_year_delete(text, integer), retention_window_delete(text, integer) to pfp_deadlines;
grant execute on function retention_request_next_due(text) to pfp_app, pfp_staff, pfp_provider, pfp_deadlines;

-- pfp_purge: the append-only tables' rows past retention, and nothing
-- sooner, whatever it asks for.
grant execute on function app_now(), app_custody_purge_due(text, timestamptz), app_ledger_purge_due(text, timestamptz) to pfp_purge;
create policy purge_select on audit_events for select to pfp_purge using (at + interval '7 years' <= app_now());
create policy purge_delete on audit_events for delete to pfp_purge using (at + interval '7 years' <= app_now());
create policy purge_select on custody_events for select to pfp_purge using (app_custody_purge_due(request_id, created_at) <= app_now());
create policy purge_delete on custody_events for delete to pfp_purge using (app_custody_purge_due(request_id, created_at) <= app_now());
grant select (id, request_id, created_at), delete on ledger_entries to pfp_purge;
create policy purge_select on ledger_entries for select to pfp_purge using (app_ledger_purge_due(request_id, created_at) <= app_now());
create policy purge_delete on ledger_entries for delete to pfp_purge using (app_ledger_purge_due(request_id, created_at) <= app_now());
