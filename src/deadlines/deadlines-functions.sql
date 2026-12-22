-- The deadlines Worker's database side, as pfp_deadlines: its hourly pass
-- (src/deadlines/run-deadline-pass.ts) lists what is due through the
-- deadline_* functions, and expires each due request through the shared
-- transition, one request per transaction. pfp_deadlines has no grant on
-- requests of its own: deadline_request_bind names the one due request a
-- transaction works on, and the policies below scope every table write the
-- transition makes to that request.

-- The request a deadlines transaction works on. The setting is an asserted
-- ID, not a credential, so it counts only for pfp_deadlines, whose work
-- comes only from its own cron and never from a request.
create or replace function app_current_deadline_request_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id from requests r
  where app_caller_has_role('pfp_deadlines') and r.id = nullif(current_setting('pfp.deadline_request', true), '')
$$;

create or replace function app_current_deadline_request_account_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.account_id from requests r where r.id = app_current_deadline_request_id()
$$;

create or replace function app_current_deadline_request_mode() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.mode from requests r where r.id = app_current_deadline_request_id()
$$;

-- A letter sent to the mail provider whose answer is not yet recorded: a
-- send_letter task exists and the request has no tracking ID. Whether the
-- provider printed it is unknown, so the request is neither canceled nor
-- expired until the task's outcome (acceptance or a definitive refusal)
-- is recorded, as caller and staff cancel refuse it.
create or replace function app_request_letter_in_flight(p_request requests) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select p_request.status_detail = 'printing' and p_request.mail_tracking_id is null
    and exists (select 1 from task_outbox t where t.task = 'send_letter' and t.subject_id = p_request.id)
$$;

-- Requests past expires_at that can still expire, oldest deadline first.
create or replace function deadline_expire_due(p_limit integer) returns table (id text)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id from requests r
  where r.status in ('awaiting_signer', 'requires_action') and r.expires_at <= app_now() and not app_request_letter_in_flight(r)
  order by r.expires_at, r.id
  limit greatest(p_limit, 0)
$$;

-- Locks a request that is still due to expire and binds it for the rest
-- of the transaction. False when it is not (another pass, a cancel or a
-- return got there first).
create or replace function deadline_request_bind(p_request_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform 1 from requests r
  where r.id = p_request_id and r.status in ('awaiting_signer', 'requires_action') and r.expires_at <= app_now()
    and not app_request_letter_in_flight(r)
  for update;
  if not found then
    return false;
  end if;
  perform set_config('pfp.deadline_request', p_request_id, true);
  return true;
end
$$;

-- The earliest due time still left in a deadline class, or null when it
-- has none. The pass puts the class's next marker from it, so a class
-- wakes again without every writer putting a marker.
create or replace function deadline_next_due(p_class text) returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_class = 'request_expiry' then
    return (select min(r.expires_at) from requests r where r.status in ('awaiting_signer', 'requires_action') and not app_request_letter_in_flight(r));
  end if;
  if p_class in ('request_retention', 'intake_retention', 'hold_expiry', 'release_addresses', 'closed_account_users',
      'request_logs', 'events', 'idempotency_keys', 'sessions', 'email_tokens', 'provider_events',
      'purge_custody', 'purge_audit', 'purge_ledger', 'requests_7y', 'top_ups_7y', 'closed_accounts_7y', 'staff_emails_7y', 'account_exports') then
    return app_retention_next_due(p_class);
  end if;
  perform app_raise('ERR_INTERNAL');
  return null;
end
$$;

grant execute on function deadline_expire_due(integer), deadline_request_bind(text), deadline_next_due(text) to pfp_deadlines;
grant execute on function app_now(), app_current_deadline_request_id(), app_current_deadline_request_account_id(),
  app_current_deadline_request_mode() to pfp_deadlines;

-- The bound request's rows, for the shared transition and the event it
-- records: the request (never its link token HMACs), its fields, charges,
-- tracking events and events, and the outbox rows of its events.
do $$
begin
  execute (
    select format('grant select (%s) on requests to pfp_deadlines', string_agg(quote_ident(attname), ', ' order by attnum))
    from pg_attribute
    where attrelid = 'public.requests'::regclass and attnum > 0 and not attisdropped
      and attname not in ('signer_token_hmac', 'signer_link_hmac', 'pdf_token_hmac')
  );
end
$$;
grant update (status, status_detail, outcome, updated_at, received_at, completed_at, canceled_at,
  signer_token_hmac, signer_link_hmac, pdf_token_hmac) on requests to pfp_deadlines;
create policy deadline_request on requests to pfp_deadlines
  using (id = app_current_deadline_request_id())
  with check (id = app_current_deadline_request_id());

grant select on signature_fields, outbound_events to pfp_deadlines;
create policy deadline_request on signature_fields for select to pfp_deadlines using (request_id = app_current_deadline_request_id());
create policy deadline_request on outbound_events for select to pfp_deadlines using (request_id = app_current_deadline_request_id());

grant select, update on request_charges to pfp_deadlines;
create policy deadline_request on request_charges to pfp_deadlines
  using (request_id = app_current_deadline_request_id())
  with check (request_id = app_current_deadline_request_id());

-- Events of the bound request's account and mode are readable, so a new
-- event still sorts after the account's last one; only the request's own
-- may be written.
grant select on events to pfp_deadlines;
grant insert (id, account_id, mode, type, object_id, request_id, snapshot_sealed, api_version, created_at) on events to pfp_deadlines;
create policy deadline_request on events to pfp_deadlines
  using (account_id = app_current_deadline_request_account_id() and mode = app_current_deadline_request_mode())
  with check (request_id = app_current_deadline_request_id() and account_id = app_current_deadline_request_account_id()
    and mode = app_current_deadline_request_mode());
grant insert on event_outbox to pfp_deadlines;
create policy deadline_request on event_outbox for insert to pfp_deadlines
  with check (account_id = app_current_deadline_request_account_id() and mode = app_current_deadline_request_mode()
    and event_id in (select e.id from events e where e.request_id = app_current_deadline_request_id()));
