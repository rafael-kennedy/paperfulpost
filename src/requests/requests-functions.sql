-- Audit rows for request actions that pfp_app performs by direct update: a
-- rotated signer link and deleted request data.
create or replace function app_audit_request_change() returns trigger
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if old.signer_token_hmac is not null and new.signer_token_hmac is not null
     and old.signer_token_hmac <> new.signer_token_hmac then
    perform app_audit('AUDIT_SIGNER_LINK_ROTATED', 'request', new.id, new.account_id, new.mode, '{}'::jsonb);
  end if;
  if old.data_deleted_at is null and new.data_deleted_at is not null then
    perform app_audit('AUDIT_REQUEST_DATA_DELETED', 'request', new.id, new.account_id, new.mode, '{}'::jsonb);
  end if;
  return new;
end
$$;

create trigger requests_audit after update on requests
  for each row execute function app_audit_request_change();

-- The request's files: the caller's PDF, the returned scan and each
-- derived scan of an intake page of the request.
create or replace function app_request_file_ids(p_request requests) returns setof text
language sql stable security definer set search_path = public, pg_temp as $$
  select f.id from files f
  where (f.id in (p_request.file_id, p_request.result_scan_file_id)
      or f.id in (select p.derived_scan_file_id from intake_pages p where p.request_id = p_request.id))
    and f.account_id = p_request.account_id and f.mode = p_request.mode
$$;

-- The scans among them.
create or replace function app_request_scan_file_ids(p_request requests) returns setof text
language sql stable security definer set search_path = public, pg_temp as $$
  select f.id from files f
  where (f.id = p_request.result_scan_file_id or f.id in (select p.derived_scan_file_id from intake_pages p where p.request_id = p_request.id))
    and f.account_id = p_request.account_id and f.mode = p_request.mode
$$;

-- The object keys of a request's deleted parts still stored: each deleted
-- file's object, the caller's upload skeleton once its file is deleted,
-- and the stamped document and a mailed request's letter once its data or
-- documents are deleted. Each stays named until its remover forgets it.
create or replace function app_request_object_keys(p_request requests) returns setof text
language sql stable security definer set search_path = public, pg_temp as $$
  select f.object_key from files f
  where f.id in (select app_request_file_ids(p_request)) and f.deleted_at is not null and f.object_key is not null
  union all
  select f.skeleton_object_key from files f
  where f.id = p_request.file_id and f.account_id = p_request.account_id and f.mode = p_request.mode
    and f.deleted_at is not null and f.skeleton_object_key is not null
  union all
  select r.stamped_object_key from requests r
  where r.id = p_request.id and r.stamped_object_key is not null and coalesce(r.data_deleted_at, r.documents_deleted_at) is not null
  union all
  select r.letter_object_key from requests r
  where r.id = p_request.id and r.letter_object_key is not null and coalesce(r.data_deleted_at, r.documents_deleted_at) is not null
$$;

-- Forgets one removed object of a request's deleted parts.
create or replace function app_request_forget_object(p_request requests, p_object_key text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update files f set object_key = null
  where f.id in (select app_request_file_ids(p_request)) and f.deleted_at is not null and f.object_key = p_object_key;
  update files f set skeleton_object_key = null
  where f.id = p_request.file_id and f.account_id = p_request.account_id and f.mode = p_request.mode
    and f.deleted_at is not null and f.skeleton_object_key = p_object_key;
  update requests set stamped_object_key = null
  where id = p_request.id and stamped_object_key = p_object_key and coalesce(data_deleted_at, documents_deleted_at) is not null;
  update requests set letter_object_key = null
  where id = p_request.id and letter_object_key = p_object_key and coalesce(data_deleted_at, documents_deleted_at) is not null;
end
$$;

-- Locks a request for deleting its data, after the open intakes holding a
-- page of it: the order the staff intake functions take them in
-- (app_intake_claimed, then the request), so a delete racing a split or
-- an outcome waits instead of deadlocking.
create or replace function app_request_lock_for_delete(p_request_id text) returns requests
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  perform 1 from intakes i
  where i.closed_at is null and exists (select 1 from intake_pages p where p.intake_id = i.id and p.request_id = p_request_id)
  for update of i;
  select * into v_request from requests where id = p_request_id for update;
  return v_request;
end
$$;

-- Deletes every personal part of a request at once: the signer fields
-- (with the plain city and state), the signature fields' labels and
-- anchor texts (caller text that may name a person), metadata and every
-- stored copy of it (event snapshots, delivery payloads, saved idempotent
-- responses of the request and its files, whose body fingerprints become
-- the sentinel 'deleted:' and the route the key was claimed on), the
-- request's metadata_index rows and name and address HMACs; revokes both
-- links, and marks its files deleted. Each file's wrapped data key and
-- sealed metadata go in the same transaction, so its stored document can
-- no longer be opened (crypto-shredding). An envelope not split yet still
-- holds the request's pages in its upload: it is marked, and its split
-- deletes the upload at once. The custody chain stays and gains an entry
-- naming why.
create or replace function app_request_shred_data(p_request requests, p_reason text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update files f set data_key_wrapped = null, metadata_sealed = null, deleted_at = app_now()
  where f.id in (select app_request_file_ids(p_request)) and f.deleted_at is null;
  update requests set
    signer_name_sealed = null, signer_address_sealed = null, metadata_sealed = null,
    name_hmac = null, address_hmac = null, signer_token_hmac = null, signer_link_hmac = null, pdf_token_hmac = null,
    signer_city = null, signer_state = null,
    data_deleted_at = app_now(), updated_at = app_now()
  where id = p_request.id;
  update signature_fields s set label = null, anchor_text = null, data_deleted_at = app_now()
  where s.request_id = p_request.id and s.account_id = p_request.account_id and s.mode = p_request.mode;
  delete from metadata_index m
  where m.request_id = p_request.id and m.account_id = p_request.account_id and m.mode = p_request.mode;
  update webhook_deliveries d set payload_sealed = null
  from events e
  where d.event_id = e.id and e.request_id = p_request.id
    and e.account_id = p_request.account_id and e.mode = p_request.mode and d.payload_sealed is not null;
  update events e set snapshot_sealed = null
  where e.request_id = p_request.id and e.account_id = p_request.account_id and e.mode = p_request.mode;
  -- The row stays, so a same-key retry on the same route still replays
  -- this request instead of creating a second one; the route, which holds
  -- no personal data, keeps a reuse on another route or method answered
  -- idempotency_key_reused.
  update idempotency_keys i set response_sealed = null, request_sha256 = 'deleted:' || i.route
  where i.request_id in (p_request.id, p_request.file_id, p_request.result_scan_file_id)
    and i.account_id = p_request.account_id and i.mode = p_request.mode;
  update intakes i set upload_delete_due = coalesce(i.upload_delete_due, app_now())
  where i.state = 'open' and exists (select 1 from intake_pages p where p.intake_id = i.id and p.request_id = p_request.id);
  perform app_original_withdraw_pending_release(p_request.id);
  perform app_custody_append_request(p_request, 'request.data_deleted', jsonb_build_object('reason', p_reason));
end
$$;

-- delete_data. Refuses an open request with ERR_REQUEST_OPEN and one
-- under legal hold with ERR_LEGAL_HOLD, and changes nothing; otherwise
-- deletes the request's data (app_request_shred_data), which also puts a
-- held original on the custodian's shred list.
-- Returns the object keys still stored (app_request_object_keys), which
-- stay set until the API has removed each object and called
-- request_object_removed, so a repeat call returns what a failed attempt
-- left behind. Runs as the caller's API key, held to its own account and
-- mode like every pfp_app read.
create or replace function request_delete_data(p_request_id text) returns table (object_key text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  -- The intakes are found through the request held to the caller's
  -- account and mode.
  if not exists (select 1 from requests r where r.id = p_request_id and r.account_id = app_current_account_id() and r.mode = app_current_mode()) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  v_request := app_request_lock_for_delete(p_request_id);
  if v_request.data_deleted_at is null then
    if v_request.status not in ('completed', 'canceled', 'expired') then
      perform app_raise('ERR_REQUEST_OPEN');
    end if;
    if v_request.legal_hold then
      perform app_raise('ERR_LEGAL_HOLD');
    end if;
    perform app_request_shred_data(v_request, 'delete_data');
  end if;
  return query select app_request_object_keys(r) from requests r where r.id = v_request.id;
end
$$;

-- After delete_data, once the API has removed one stored object: forgets
-- its key, so later calls stop returning it. Only for a request whose data
-- was deleted, and only keys of that request's own objects.
create or replace function request_object_removed(p_request_id text, p_object_key text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  select * into v_request from requests
  where id = p_request_id and account_id = app_current_account_id() and mode = app_current_mode()
    and data_deleted_at is not null
  for update;
  if v_request.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform app_request_forget_object(v_request, p_object_key);
end
$$;

grant execute on function request_delete_data(text) to pfp_app;
grant execute on function request_object_removed(text, text) to pfp_app;
