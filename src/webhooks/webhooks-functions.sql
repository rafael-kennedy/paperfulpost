-- Endpoint audit rows (R1-16), from a trigger so no writer skips them.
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

-- pfp_queue_webhooks has no table grants: the consumer and the sweeper
-- (unit 4) work only through these four functions (R2-6), which never
-- return request content beyond sealed payloads.

-- Undispatched rows enqueued more than 5 minutes ago, oldest first, at most
-- 500 a run; each returned row's enqueued_at is moved to now, so a row that
-- is only slow is re-sent at most every 5 minutes (R3-7).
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
returns table (endpoint_id text, url text, payload_style text, static_ip boolean, secret_wrapped text, secret_key_version integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select w.id, w.url, w.payload_style, w.static_ip, w.secret_wrapped, w.secret_key_version
  from event_outbox o
  join events e on e.id = o.event_id
  left join requests r on r.id = e.request_id and r.account_id = e.account_id and r.mode = e.mode
  join webhook_endpoints w on w.account_id = e.account_id and w.mode = e.mode
  where o.id = p_outbox_id
    and w.deleted_at is null
    and (cardinality(w.enabled_events) = 0 or e.type = any(w.enabled_events))
    and (r.webhook_endpoint_id is null or w.id = r.webhook_endpoint_id)
  order by w.id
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

grant execute on function outbox_pending(integer), outbox_targets(uuid), delivery_record(uuid, text), outbox_mark_dispatched(uuid)
  to pfp_queue_webhooks;
