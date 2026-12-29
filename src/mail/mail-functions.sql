-- Lob's side of a mailed request, as pfp_provider: the send_letter task
-- (src/mail/send-letter-task.ts) and the Lob webhook
-- (src/mail/lob-webhook-routes.ts). pfp_provider has no grant on requests
-- of its own: lob_request_bind names the one request a transaction works
-- on, and the policies below scope every table write the shared
-- transition makes to that request.

-- The request a provider transaction works on. The setting is an asserted
-- ID, not a credential, so it counts only for pfp_provider, whose work
-- arrives only from our own task queue or after Lob's signature check.
create or replace function app_current_provider_request_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id from requests r
  where app_caller_has_role('pfp_provider') and r.id = nullif(current_setting('pfp.provider_request', true), '')
$$;

create or replace function app_current_provider_request_account_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.account_id from requests r where r.id = app_current_provider_request_id()
$$;

create or replace function app_current_provider_request_mode() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select r.mode from requests r where r.id = app_current_provider_request_id()
$$;

-- Locks a mailed request (of p_mode, or of either mode when p_mode is
-- null) and binds it for the rest of the transaction. Returns what the
-- letter needs: the sealing context, the sealed signer, the stamped PDF
-- and, for an incremental one, the original it follows. No row for an
-- unknown request or one not mailed.
create or replace function lob_request_bind(p_request_id text, p_mode text)
returns table (
  account_id text, mode text, status text, status_detail text, delivery text, mail_tracking_id text, created_at timestamptz,
  data_key_wrapped text, key_version integer, stamped_object_key text, stamped_layout text,
  signer_name_sealed text, signer_address_sealed text,
  file_id text, file_object_key text, file_data_key_wrapped text, file_key_version integer
)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  return query
    select r.account_id, r.mode, r.status, r.status_detail, r.delivery, r.mail_tracking_id, r.created_at,
      r.data_key_wrapped, r.key_version, r.stamped_object_key, r.stamped_layout,
      r.signer_name_sealed, r.signer_address_sealed,
      f.id, f.object_key, f.data_key_wrapped, f.key_version
    from requests r left join files f on f.id = r.file_id
    where r.id = p_request_id and (p_mode is null or r.mode = p_mode) and r.delivery in ('mail', 'mail_with_return_envelope')
    for update of r;
  if found then
    perform set_config('pfp.provider_request', p_request_id, true);
  end if;
end
$$;

-- Lob accepted the bound request's letter: its letter ID (or the fake
-- provider's tracking ID and stored copy) goes on the request, once.
-- False when the request already holds another letter ID.
create or replace function lob_letter_accepted(p_tracking_id text, p_letter_object_key text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update requests set mail_tracking_id = p_tracking_id, letter_object_key = coalesce(p_letter_object_key, letter_object_key)
  where id = app_current_provider_request_id() and (mail_tracking_id is null or mail_tracking_id = p_tracking_id);
  return found;
end
$$;

-- A live letter Lob rejected gives back the slot its create took, in the
-- month it was taken: the account's share and the global count. Called
-- after the lob_failure cancel, whose refund locked the balance first.
create or replace function lob_letter_slot_return() returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
  v_month timestamptz;
begin
  select * into v_request from requests r
  where r.id = app_current_provider_request_id() and r.status = 'canceled' and r.status_detail = 'lob_failure';
  if v_request.id is null or v_request.mode <> 'live' then
    return;
  end if;
  v_month := date_trunc('month', v_request.created_at at time zone 'UTC') at time zone 'UTC';
  update spend_counters set used = used - 1
  where counter = 'letter' and period_start = v_month and account_id in (v_request.account_id, '*') and used > 0;
end
$$;

-- Claims a Lob event ID for this transaction, as stripe_event_claim does
-- for Stripe: false when it was already handled.
create or replace function lob_event_claim(p_event_id text, p_type text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  insert into provider_events (provider, event_id, type, received_at)
  values ('lob', p_event_id, p_type, app_now())
  on conflict (provider, event_id) do nothing;
  return found;
end
$$;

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

grant execute on function outbound_event_record(text, text, text, text, timestamptz), lob_request_bind(text, text),
  lob_letter_accepted(text, text), lob_letter_slot_return(), lob_event_claim(text, text) to pfp_provider;
grant execute on function app_current_provider_request_id(), app_current_provider_request_account_id(), app_current_provider_request_mode()
  to pfp_provider;

-- The bound request's rows, for the shared transition and the event it
-- records: the request (never its link token HMACs), its fields, charges,
-- tracking events and events, and the outbox rows of its events.
do $$
begin
  execute (
    select format('grant select (%s) on requests to pfp_provider', string_agg(quote_ident(attname), ', ' order by attnum))
    from pg_attribute
    where attrelid = 'public.requests'::regclass and attnum > 0 and not attisdropped
      and attname not in ('signer_token_hmac', 'signer_link_hmac', 'pdf_token_hmac')
  );
end
$$;
grant update (status, status_detail, outcome, updated_at, received_at, completed_at, canceled_at,
  signer_token_hmac, signer_link_hmac, pdf_token_hmac) on requests to pfp_provider;
create policy provider_request on requests to pfp_provider
  using (id = app_current_provider_request_id())
  with check (id = app_current_provider_request_id());

grant select on signature_fields, outbound_events to pfp_provider;
create policy provider_request on signature_fields for select to pfp_provider using (request_id = app_current_provider_request_id());
create policy provider_request on outbound_events for select to pfp_provider using (request_id = app_current_provider_request_id());

grant select, update on request_charges to pfp_provider;
create policy provider_request on request_charges to pfp_provider
  using (request_id = app_current_provider_request_id())
  with check (request_id = app_current_provider_request_id());

-- Events of the bound request's account and mode are readable, so a new
-- event still sorts after the account's last one; only the request's own
-- may be written.
create policy provider_request on events to pfp_provider
  using (account_id = app_current_provider_request_account_id() and mode = app_current_provider_request_mode())
  with check (request_id = app_current_provider_request_id() and account_id = app_current_provider_request_account_id()
    and mode = app_current_provider_request_mode());
create policy provider_request on event_outbox for insert to pfp_provider
  with check (account_id = app_current_provider_request_account_id() and mode = app_current_provider_request_mode()
    and event_id in (select e.id from events e where e.request_id = app_current_provider_request_id()));
