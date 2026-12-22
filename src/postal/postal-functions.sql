create or replace function imb_serial_take() returns bigint
language sql volatile security definer set search_path = public, pg_temp as $$
  select nextval('imb_serial')
$$;

grant usage on sequence imb_serial to definer_owner;
grant execute on function imb_serial_take() to pfp_app;
