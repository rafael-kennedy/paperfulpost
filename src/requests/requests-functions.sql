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
