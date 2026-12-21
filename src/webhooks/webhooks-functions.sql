-- Endpoint audit rows, from a trigger so no writer skips them.
create or replace function app_audit_webhook_endpoint_change() returns trigger
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    perform app_audit('AUDIT_WEBHOOK_ENDPOINT_CREATED', 'webhook_endpoint', new.id, new.account_id, new.mode, '{}'::jsonb);
    perform app_audit('AUDIT_WEBHOOK_SECRET_ISSUED', 'webhook_endpoint', new.id, new.account_id, new.mode, '{}'::jsonb);
    return new;
  end if;
  if old.deleted_at is null and new.deleted_at is not null then
    perform app_audit('AUDIT_WEBHOOK_ENDPOINT_DELETED', 'webhook_endpoint', new.id, new.account_id, new.mode, '{}'::jsonb);
    return new;
  end if;
  if old.secret_wrapped <> new.secret_wrapped then
    perform app_audit('AUDIT_WEBHOOK_SECRET_ISSUED', 'webhook_endpoint', new.id, new.account_id, new.mode, '{}'::jsonb);
  end if;
  if (old.url, old.payload_style, old.enabled_events, old.static_ip)
     is distinct from (new.url, new.payload_style, new.enabled_events, new.static_ip) then
    perform app_audit('AUDIT_WEBHOOK_ENDPOINT_UPDATED', 'webhook_endpoint', new.id, new.account_id, new.mode, '{}'::jsonb);
  end if;
  return new;
end
$$;

create trigger webhook_endpoints_audit after insert or update on webhook_endpoints
  for each row execute function app_audit_webhook_endpoint_change();

-- static_ip is not settable through the API until the add-on exists: the API
-- role can neither create an endpoint with it nor change it. Invoker rights,
-- so current_user is the role that wrote.
create or replace function app_guard_webhook_static_ip() returns trigger
language plpgsql volatile set search_path = public, pg_temp as $$
begin
  if current_user = 'pfp_app' and new.static_ip is distinct from (case when tg_op = 'INSERT' then false else old.static_ip end) then
    -- Raised inline: the writing role may not execute app_raise.
    raise exception using message = 'ERR_INVALID_REQUEST', errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger webhook_endpoints_static_ip before insert or update on webhook_endpoints
  for each row execute function app_guard_webhook_static_ip();

-- pfp_queue_webhooks has no table grants: the consumer and the sweeper work
-- only through these functions, which never return request content beyond
-- sealed snapshots, and the keys only the vault can unwrap.

-- Undispatched rows enqueued more than 5 minutes ago, oldest first, at most
-- 500 a run; each returned row's enqueued_at is moved to now, so a row that
-- is only slow is re-sent at most every 5 minutes.
create or replace function outbox_pending(p_limit integer) returns setof uuid
language sql volatile security definer set search_path = public, pg_temp as $$
  with due as (
    select o.id from event_outbox o
    where o.dispatched_at is null and o.enqueued_at <= app_now() - interval '5 minutes'
    order by o.enqueued_at, o.id
    limit least(greatest(coalesce(p_limit, 0), 0), 500)
    for update skip locked
  )
  update event_outbox o set enqueued_at = app_now() from due where o.id = due.id returning o.id
$$;

-- The endpoints an outbox row's event goes to: the event's own account and
-- mode only, not deleted, subscribed to the type, and, when the request
-- names an endpoint, that one alone.
create or replace function outbox_targets(p_outbox_id uuid)
returns table (endpoint_id text)
language sql stable security definer set search_path = public, pg_temp as $$
  select w.id
  from event_outbox o
  join events e on e.id = o.event_id
  left join requests r on r.id = e.request_id and r.account_id = e.account_id and r.mode = e.mode
  join webhook_endpoints w on w.account_id = e.account_id and w.mode = e.mode
  where o.id = p_outbox_id
    and w.deleted_at is null
    and ('*' = any(w.enabled_events) or e.type = any(w.enabled_events))
    and (r.webhook_endpoint_id is null or w.id = r.webhook_endpoint_id)
  order by w.id
  -- The 16-endpoint cap per account and mode bounds the fan-out of
  -- one event even if a row slipped past it.
  limit 16
$$;

-- Records one delivery before its message is sent. Returns the delivery ID,
-- or null when this (outbox row, endpoint) pair already has one, so a
-- duplicate outbox message sends nothing. Refuses a pair whose account or
-- mode differ.
create or replace function delivery_record(p_outbox_id uuid, p_endpoint_id text) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_event events;
  v_id uuid;
begin
  select e.* into v_event from event_outbox o join events e on e.id = o.event_id where o.id = p_outbox_id;
  if v_event.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if not exists (
    select 1 from webhook_endpoints w
    where w.id = p_endpoint_id and w.account_id = v_event.account_id and w.mode = v_event.mode and w.deleted_at is null
  ) then
    perform app_raise('ERR_DELIVERY_ACCOUNT_MISMATCH');
  end if;
  insert into webhook_deliveries (outbox_id, endpoint_id, event_id, account_id, mode, status, next_attempt_at, created_at, updated_at)
  values (p_outbox_id, p_endpoint_id, v_event.id, v_event.account_id, v_event.mode, 'pending', app_now(), app_now(), app_now())
  on conflict (outbox_id, endpoint_id) do nothing
  returning id into v_id;
  return v_id;
end
$$;

create or replace function outbox_mark_dispatched(p_outbox_id uuid) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  update event_outbox set dispatched_at = app_now() where id = p_outbox_id and dispatched_at is null
$$;

-- Deliveries of this outbox row that were recorded at least a minute ago
-- and never attempted: their first message was lost (the consumer died
-- between recording them and sending it), so a second pass of the outbox
-- row sends them again. Two copies of one message an instant apart find
-- nothing here, and delivery_claim lets one attempt through either way.
create or replace function outbox_unsent_deliveries(p_outbox_id uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select d.id from webhook_deliveries d
  where d.outbox_id = p_outbox_id and d.status = 'pending' and d.attempts = 0 and d.claimed_at is null
    and d.created_at <= app_now() - interval '1 minute'
  order by d.endpoint_id
$$;

-- Takes attempt p_attempt of one delivery, or returns no row when this
-- attempt was already taken (a duplicate or late queue message), the
-- delivery is finished, or its endpoint is gone (then it is marked
-- failed). An attempt claimed more than 2 minutes ago and never finished
-- was a crashed Worker and may be taken again. Returns what the consumer
-- needs to build, sign and send the body: the event, its sealed snapshot
-- with the request key it is sealed under, and the endpoint with its
-- secret (and the one it replaced, while that still signs), all of the
-- delivery's own account and mode.
create or replace function delivery_claim(p_delivery_id uuid, p_attempt integer)
returns table (
  event_id text, event_type text, mode text, account_id text, object_id text, request_id text, api_version text,
  event_created_at timestamptz, snapshot_sealed text, request_data_key_wrapped text, request_key_version integer,
  endpoint_id text, url text, payload_style text, static_ip boolean, secret_wrapped text, secret_key_version integer,
  previous_secret_wrapped text, previous_key_version integer
)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_delivery webhook_deliveries;
begin
  select d.* into v_delivery from webhook_deliveries d where d.id = p_delivery_id for update;
  if v_delivery.id is null or v_delivery.status <> 'pending' then
    return;
  end if;
  if not exists (
    select 1 from webhook_endpoints w
    where w.id = v_delivery.endpoint_id and w.account_id = v_delivery.account_id and w.mode = v_delivery.mode and w.deleted_at is null
  ) then
    update webhook_deliveries set status = 'failed', claimed_at = null, next_attempt_at = null, updated_at = app_now() where id = v_delivery.id;
    return;
  end if;
  if not (
    (v_delivery.attempts = p_attempt - 1 and v_delivery.claimed_at is null)
    or (v_delivery.attempts = p_attempt and v_delivery.claimed_at is not null and v_delivery.claimed_at <= app_now() - interval '2 minutes')
  ) then
    return;
  end if;
  update webhook_deliveries set attempts = p_attempt, claimed_at = app_now(), next_attempt_at = null, updated_at = app_now()
  where id = v_delivery.id;
  return query
    select e.id, e.type, e.mode, e.account_id, e.object_id, e.request_id, e.api_version, e.created_at, e.snapshot_sealed,
      r.data_key_wrapped, r.key_version, w.id, w.url, w.payload_style, w.static_ip, w.secret_wrapped, w.secret_key_version,
      case when w.previous_secret_expires_at > app_now() then w.previous_secret_wrapped end,
      case when w.previous_secret_expires_at > app_now() then w.previous_key_version end
    from events e
    join webhook_endpoints w on w.id = v_delivery.endpoint_id and w.account_id = e.account_id and w.mode = e.mode
    left join requests r on r.id = e.request_id and r.account_id = e.account_id and r.mode = e.mode
    where e.id = v_delivery.event_id and e.account_id = v_delivery.account_id and e.mode = v_delivery.mode;
end
$$;

-- Ends a claimed attempt: succeeded, failed for good (no next attempt), or
-- pending until p_next_attempt_at. Returns false when the claim is no
-- longer this attempt's, so the caller schedules nothing.
create or replace function delivery_finish(p_delivery_id uuid, p_attempt integer, p_status_code integer, p_succeeded boolean, p_next_attempt_at timestamptz)
returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update webhook_deliveries set
    status = case when p_succeeded then 'succeeded' when p_next_attempt_at is null then 'failed' else 'pending' end,
    claimed_at = null,
    next_attempt_at = case when p_succeeded then null else p_next_attempt_at end,
    last_status_code = p_status_code,
    updated_at = app_now()
  where id = p_delivery_id and attempts = p_attempt and claimed_at is not null and status = 'pending';
  return found;
end
$$;

-- A delivery message that crashed the consumer on every try (Queues gave up
-- after max_retries and moved it to the dead-letter queue): the delivery is
-- failed and its claim released, so it is neither left pending forever nor
-- taken again. Only the attempt the message named (claimed or not yet
-- claimed) is touched; a delivery that finished or moved on to a later
-- attempt is left alone. Returns whether it failed the delivery.
create or replace function delivery_dead_letter(p_delivery_id uuid, p_attempt integer) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update webhook_deliveries set status = 'failed', claimed_at = null, next_attempt_at = null, updated_at = app_now()
  where id = p_delivery_id and status = 'pending' and attempts in (p_attempt - 1, p_attempt);
  return found;
end
$$;

grant execute on function outbox_pending(integer), outbox_targets(uuid), delivery_record(uuid, text), outbox_mark_dispatched(uuid),
  outbox_unsent_deliveries(uuid), delivery_claim(uuid, integer), delivery_finish(uuid, integer, integer, boolean, timestamptz),
  delivery_dead_letter(uuid, integer)
  to pfp_queue_webhooks;

-- POST /v1/events/{id}/resend (api.md), as the
-- caller's key. Sends the event again to its endpoints as they are now:
-- a delivery that finished (succeeded or failed) starts over at attempt 1,
-- an endpoint with no delivery yet gets one, one never attempted is sent
-- again, and a delivery between attempts is left to its own schedule. Returns the deliveries to send now. The
-- event must be this key's own, and at most 30 days old. When there is
-- anything to send, the outbox row goes back to undispatched with
-- enqueued_at now, so if the caller's send after commit fails, the
-- sweeper re-enqueues the row about 5 minutes later and the consumer's
-- next pass sends the deliveries never attempted; when
-- the send works, that pass finds nothing left and marks it dispatched.
create or replace function event_resend(p_event_id text) returns setof uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_outbox event_outbox;
  v_target record;
  v_id uuid;
  v_any boolean := false;
begin
  select o.* into v_outbox from event_outbox o join events e on e.id = o.event_id
  where e.id = p_event_id and e.account_id = app_current_account_id() and e.mode = app_current_mode()
    and o.account_id = e.account_id and o.mode = e.mode and e.created_at >= app_now() - interval '30 days';
  if v_outbox.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  for v_target in select t.endpoint_id from outbox_targets(v_outbox.id) t loop
    v_id := delivery_record(v_outbox.id, v_target.endpoint_id);
    if v_id is null then
      update webhook_deliveries set status = 'pending', attempts = 0, claimed_at = null, next_attempt_at = app_now(),
        last_status_code = null, updated_at = app_now()
      where outbox_id = v_outbox.id and endpoint_id = v_target.endpoint_id and status in ('succeeded', 'failed')
      returning id into v_id;
    end if;
    if v_id is null then
      -- Never attempted: its first message may have been lost (a resend
      -- whose send failed), so send it again; delivery_claim lets one
      -- attempt through.
      select d.id into v_id from webhook_deliveries d
      where d.outbox_id = v_outbox.id and d.endpoint_id = v_target.endpoint_id and d.status = 'pending' and d.attempts = 0 and d.claimed_at is null;
    end if;
    if v_id is not null then
      v_any := true;
      return next v_id;
    end if;
  end loop;
  if v_any then
    update event_outbox set dispatched_at = null, enqueued_at = app_now() where id = v_outbox.id;
  end if;
end
$$;

grant execute on function event_resend(text) to pfp_app;

-- A new signing secret for an endpoint of the caller's own account and
-- mode, from the vault. The secret it replaces keeps signing alongside it
-- for 24 hours, so a receiver can switch without missing a delivery; a
-- rotation inside those 24 hours drops the oldest. pfp_app cannot read
-- either wrapped secret, so the swap happens here. Returns when the old
-- secret stops signing.
create or replace function webhook_endpoint_rotate_secret(p_endpoint_id text, p_secret_wrapped text, p_key_version integer) returns timestamptz
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_expires timestamptz;
begin
  update webhook_endpoints set
    previous_secret_wrapped = secret_wrapped, previous_key_version = secret_key_version,
    previous_secret_expires_at = app_now() + interval '24 hours',
    secret_wrapped = p_secret_wrapped, secret_key_version = p_key_version, updated_at = app_now()
  where id = p_endpoint_id and account_id = app_current_account_id() and mode = app_current_mode() and deleted_at is null
  returning previous_secret_expires_at into v_expires;
  if v_expires is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  return v_expires;
end
$$;

grant execute on function webhook_endpoint_rotate_secret(text, text, integer) to pfp_app;
