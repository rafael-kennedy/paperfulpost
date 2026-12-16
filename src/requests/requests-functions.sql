-- Audit rows for request actions that pfp_app performs by direct update
-- (R1-16): a rotated signer link and deleted request data.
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

-- delete_data (plan 0002, unit 2, R3-2). Refuses an open request with
-- ERR_REQUEST_OPEN and changes nothing. On a canceled or final request it
-- removes the signer fields, metadata and every stored copy of it (event
-- snapshots, delivery payloads, saved idempotent responses), the request's
-- metadata_index rows and name and address HMACs, revokes both links, and
-- marks its files deleted. The custody chain stays and gains an entry.
-- Returns the object keys whose stored documents the API then deletes; a
-- second call returns none. Runs as the caller's API key, held to its own
-- account and mode like every pfp_app read.
create or replace function request_delete_data(p_request_id text) returns table (object_key text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
  v_keys text[];
begin
  select * into v_request from requests
  where id = p_request_id and account_id = app_current_account_id() and mode = app_current_mode()
  for update;
  if v_request.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if v_request.data_deleted_at is not null then
    return;
  end if;
  if v_request.status not in ('completed', 'canceled', 'expired') then
    perform app_raise('ERR_REQUEST_OPEN');
  end if;
  select array_remove(array_agg(f.object_key) || v_request.stamped_object_key, null) into v_keys
  from files f
  where f.id in (v_request.file_id, v_request.result_scan_file_id)
    and f.account_id = v_request.account_id and f.mode = v_request.mode;
  update files f set object_key = null, deleted_at = app_now()
  where f.id in (v_request.file_id, v_request.result_scan_file_id)
    and f.account_id = v_request.account_id and f.mode = v_request.mode and f.deleted_at is null;
  update requests set
    signer_name_sealed = null, signer_address_sealed = null, metadata_sealed = null,
    name_hmac = null, address_hmac = null, signer_token_hmac = null, pdf_token_hmac = null,
    stamped_object_key = null, data_deleted_at = app_now(), updated_at = app_now()
  where id = v_request.id;
  delete from metadata_index m
  where m.request_id = v_request.id and m.account_id = v_request.account_id and m.mode = v_request.mode;
  update webhook_deliveries d set payload_sealed = null
  from events e
  where d.event_id = e.id and e.request_id = v_request.id
    and e.account_id = v_request.account_id and e.mode = v_request.mode and d.payload_sealed is not null;
  update events e set snapshot_sealed = null
  where e.request_id = v_request.id and e.account_id = v_request.account_id and e.mode = v_request.mode;
  update idempotency_keys i set response_sealed = null
  where i.request_id = v_request.id and i.account_id = v_request.account_id and i.mode = v_request.mode;
  perform custody_append(v_request.id, 'request.data_deleted', '{}'::jsonb);
  return query select unnest(coalesce(v_keys, '{}'::text[]));
end
$$;

grant execute on function request_delete_data(text) to pfp_app;
