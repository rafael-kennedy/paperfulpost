-- Barcode serials for new requests, and the deadlines Worker's side of the
-- nightly IV-MTR pull: it lists the requests whose returned envelope can
-- still be scanned, and binds one as it binds a due request, so the
-- deadlines_functions.sql policies cover the transition.

create or replace function imb_serial_take() returns bigint
language sql volatile security definer set search_path = public, pg_temp as $$
  select nextval('imb_serial')
$$;

grant usage on sequence imb_serial to definer_owner;
grant execute on function imb_serial_take() to pfp_app;

-- A new order each night, so no request is always past the limit.
create or replace function deadline_imb_open(p_limit integer) returns table (id text, imb_digits text)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.imb_digits from requests r
  where r.imb_digits is not null and r.status in ('awaiting_signer', 'requires_action')
  order by md5(r.id || (app_now() at time zone 'UTC')::date::text)
  limit greatest(p_limit, 0)
$$;

create or replace function deadline_imb_bind(p_request_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform 1 from requests r
  where r.id = p_request_id and r.imb_digits is not null and r.status in ('awaiting_signer', 'requires_action')
  for update;
  if not found then
    return false;
  end if;
  perform set_config('pfp.deadline_request', p_request_id, true);
  return true;
end
$$;

grant execute on function deadline_imb_open(integer), deadline_imb_bind(text) to pfp_deadlines;

grant select, insert on postal_events to pfp_deadlines;
create policy deadline_request on postal_events to pfp_deadlines
  using (request_id = app_current_deadline_request_id())
  with check (request_id = app_current_deadline_request_id() and account_id = app_current_deadline_request_account_id()
    and mode = app_current_deadline_request_mode());
