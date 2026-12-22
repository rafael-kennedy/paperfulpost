-- Lob's tracking events, written by the webhook as pfp_provider, which has
-- no grant on requests: the account comes from the request row. False when
-- the event ID is already recorded or no request of that mode has that ID.
create or replace function outbound_event_record(
  p_mode text, p_request_id text, p_lob_event_id text, p_type text, p_occurred_at timestamptz
) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  insert into outbound_events (lob_event_id, request_id, account_id, mode, type, occurred_at)
  select p_lob_event_id, r.id, r.account_id, r.mode, p_type, p_occurred_at
  from requests r where r.id = p_request_id and r.mode = p_mode
  on conflict (lob_event_id) do nothing;
  return found;
end
$$;

grant execute on function outbound_event_record(text, text, text, text, timestamptz) to pfp_provider;
