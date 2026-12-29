-- Account close and export. Close is a resumable state machine on
-- accounts.close_state: account_close_begin (the dashboard, stepped up)
-- sets closing, revokes every key and session and writes the
-- close_account task; the task (src/account-close/run-close-account-task.ts,
-- as pfp_provider) cancels what can be canceled, refunds the balance to
-- card and sets closed. Every close_* function acts on one whole account
-- and refuses unless it is closing or closed.

-- A request insert for an account that is closing or closed raises
-- ERR_ACCOUNT_CLOSED. It first takes the balance row close holds while it
-- revokes, so a create racing close either commits before close begins
-- or sees the close once it may go on. The owner arranging state in tests
-- and the seed passes, as it passes RLS.
create or replace function app_refuse_closed_insert() returns trigger
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if app_caller_is_superuser() then
    return new;
  end if;
  insert into account_balances (account_id, mode, available_cents, updated_at)
  values (new.account_id, new.mode, 0, app_now())
  on conflict (account_id, mode) do nothing;
  perform 1 from account_balances b where b.account_id = new.account_id and b.mode = new.mode for update;
  if exists (select 1 from accounts a where a.id = new.account_id and a.close_state is not null) then
    perform app_raise('ERR_ACCOUNT_CLOSED');
  end if;
  return new;
end
$$;

create trigger requests_account_open before insert on requests
  for each row execute function app_refuse_closed_insert();

-- The dashboard's close, for the signed-in account user within 10 minutes
-- of a step-up. Holding both modes' balance rows, it sets closing, revokes
-- every key and session of the account and writes the close_account task
-- (in the session's mode), whose ID it returns for the caller to send
-- after commit. From the commit on, no key or session of the account
-- resolves.
create or replace function account_close_begin() returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_account text := app_current_account_id();
  v_mode text := app_current_mode();
  v_user text := app_current_account_user_id();
  v_task uuid;
begin
  if app_current_session_id() is null or v_account is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  perform require_step_up(interval '10 minutes');
  insert into account_balances (account_id, mode, available_cents, updated_at)
  values (v_account, 'live', 0, app_now()), (v_account, 'test', 0, app_now())
  on conflict (account_id, mode) do nothing;
  perform 1 from account_balances b where b.account_id = v_account order by b.mode for update;
  update accounts set close_state = 'closing', closing_at = app_now() where id = v_account and close_state is null;
  if not found then
    perform app_raise('ERR_ACCOUNT_CLOSED');
  end if;
  update api_keys set revoked_at = app_now() where account_id = v_account and revoked_at is null;
  update account_sessions set revoked_at = app_now() where account_id = v_account and revoked_at is null;
  insert into task_outbox (account_id, mode, task, subject_id, created_at, enqueued_at)
  values (v_account, v_mode, 'close_account', v_account, app_now(), app_now())
  returning id into v_task;
  perform app_audit_account_user(v_user, 'AUDIT_ACCOUNT_CLOSE_STARTED', 'account', v_account, v_account, '{}'::jsonb);
  return v_task;
end
$$;

-- The account a close function works on, locked; raises unless it is
-- closing or closed.
create or replace function app_close_account(p_account_id text) returns accounts
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_account accounts;
begin
  select * into v_account from accounts a where a.id = p_account_id for update;
  if v_account.id is null or v_account.close_state is null then
    perform app_raise('ERR_INTERNAL');
  end if;
  return v_account;
end
$$;

-- The account's close state, for the task's start: 'closing' or 'closed'.
create or replace function close_account_state(p_account_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  return (app_close_account(p_account_id)).close_state;
end
$$;

-- The next request close cancels, locked and bound to the transaction as
-- the provider's request (the shared transition's policies), or null when
-- none is left: one awaiting its signer or needing action. A letter at
-- printing is in flight and is left to finish, as is paper already
-- received.
create or replace function close_cancelable_next(p_account_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id text;
begin
  perform app_close_account(p_account_id);
  select r.id into v_id from requests r
  where r.account_id = p_account_id
    and (r.status = 'requires_action' or (r.status = 'awaiting_signer' and r.status_detail is distinct from 'printing'))
  order by r.created_at, r.id
  limit 1
  for update;
  if v_id is not null then
    perform set_config('pfp.provider_request', v_id, true);
    perform set_config('pfp.provider_close', 'on', true);
  end if;
  return v_id;
end
$$;

-- A paid top-up close may refund: not disputed (or the dispute ended in
-- the account's favor) and not wholly refunded.
create or replace function app_close_refundable(p_top_up top_ups) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select p_top_up.status = 'paid' and p_top_up.payment_intent_id is not null
    and (p_top_up.dispute_status is null or p_top_up.dispute_status in ('won', 'warning_closed'))
    and p_top_up.refunded_cents < p_top_up.amount_cents
$$;

create or replace function app_close_balance(p_account_id text, p_mode text) returns account_balances
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_balance account_balances;
begin
  insert into account_balances (account_id, mode, available_cents, updated_at)
  values (p_account_id, p_mode, 0, app_now())
  on conflict (account_id, mode) do nothing;
  select * into v_balance from account_balances b where b.account_id = p_account_id and b.mode = p_mode for update;
  return v_balance;
end
$$;

-- Money nothing can refund to card: written off available as refund_owed,
-- keyed by the mode's latest ledger entry, so a rerun writes it once and
-- only new money writes again. Live refund_owed entries are the staff
-- admin's list of money to repay by hand.
create or replace function app_close_owe(p_account_id text, p_mode text, p_cents integer, p_top_up_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_latest text := (select e.id from ledger_entries e where e.account_id = p_account_id and e.mode = p_mode
    order by e.created_at desc, e.id desc limit 1);
begin
  perform ledger_append(p_account_id, p_mode, 'refund_owed', -p_cents, null, p_top_up_id, 'owed:' || v_latest, null);
  perform app_audit('AUDIT_REFUND_OWED', 'account', p_account_id, p_account_id, p_mode,
    jsonb_build_object('amount_cents', p_cents, 'top_up_id', p_top_up_id));
end
$$;

-- The next step of refunding one mode's balance, holding its balance row:
-- 'pending', a refund already chosen and not yet recorded (send it again,
-- under the same key); 'candidate', the newest refundable top-up, for
-- the caller to read Stripe's fee on it when fee_due and then choose;
-- 'owed', available that no top-up can take, written as refund_owed;
-- 'done' when nothing positive is left.
create or replace function close_refund_next(p_account_id text, p_mode text)
returns table (outcome text, top_up_id text, payment_intent_id text, amount_cents integer, fee_cents integer, idempotency_key text, fee_due boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_balance account_balances;
  v_top_up top_ups;
begin
  perform app_close_account(p_account_id);
  v_balance := app_close_balance(p_account_id, p_mode);
  select * into v_top_up from top_ups t
  where t.account_id = p_account_id and t.mode = p_mode and t.close_refund_cents is not null
  order by t.paid_at desc, t.id desc limit 1 for update;
  if v_top_up.id is not null then
    return query select 'pending', v_top_up.id, v_top_up.payment_intent_id, v_top_up.close_refund_cents, v_top_up.close_fee_cents,
      'close:' || v_top_up.id || ':' || v_top_up.refunded_cents, false;
    return;
  end if;
  if v_balance.available_cents <= 0 then
    return query select 'done', null::text, null::text, null::integer, null::integer, null::text, false;
    return;
  end if;
  select * into v_top_up from top_ups t
  where t.account_id = p_account_id and t.mode = p_mode and app_close_refundable(t)
  order by t.paid_at desc, t.id desc limit 1 for update;
  if v_top_up.id is null then
    perform app_close_owe(p_account_id, p_mode, v_balance.available_cents, null);
    return query select 'owed', null::text, null::text, v_balance.available_cents, null::integer, null::text, false;
    return;
  end if;
  return query select 'candidate', v_top_up.id, v_top_up.payment_intent_id, null::integer, null::integer, null::text,
    p_mode = 'live' and (select s.refund_fee_deducted from platform_settings s where s.id = 1)
      and not exists (select 1 from ledger_entries e where e.kind = 'refund_fee' and e.top_up_id = v_top_up.id);
end
$$;

-- Chooses the refund of a candidate top-up: Stripe's fee on it (the
-- caller's reading, taken once per top-up and only while fee_due), then
-- as much of the rest of available as the top-up can take. Recorded as
-- pending before Stripe is called. When the fee takes all of available,
-- it is written at once and nothing goes to Stripe.
create or replace function close_refund_choose(p_account_id text, p_mode text, p_top_up_id text, p_fee_cents integer) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_balance account_balances;
  v_top_up top_ups;
  v_fee integer;
  v_amount integer;
begin
  perform app_close_account(p_account_id);
  v_balance := app_close_balance(p_account_id, p_mode);
  select * into v_top_up from top_ups t
  where t.id = p_top_up_id and t.account_id = p_account_id and t.mode = p_mode and t.close_refund_cents is null for update;
  if v_top_up.id is null or not app_close_refundable(v_top_up) or v_balance.available_cents <= 0 or coalesce(p_fee_cents, -1) < 0 then
    return 'stale';
  end if;
  v_fee := case
    when p_mode = 'live' and (select s.refund_fee_deducted from platform_settings s where s.id = 1)
      and not exists (select 1 from ledger_entries e where e.kind = 'refund_fee' and e.top_up_id = v_top_up.id)
    then least(p_fee_cents, v_balance.available_cents)
    else 0
  end;
  v_amount := least(v_balance.available_cents - v_fee, v_top_up.amount_cents - v_top_up.refunded_cents);
  if v_amount <= 0 then
    perform ledger_append(p_account_id, p_mode, 'refund_fee', -v_fee, null, v_top_up.id, 'fee:' || v_top_up.id, null);
    return 'fee_only';
  end if;
  update top_ups set close_refund_cents = v_amount, close_fee_cents = v_fee where id = v_top_up.id;
  return 'pending';
end
$$;

-- Stripe accepted the pending refund: refund_to_card (and refund_fee,
-- when a fee was taken) keyed by Stripe's refund ID with the top-up, so
-- charge.refund.updated can match a later failure. The top-up is bound
-- for the balance.low event. Answers available before and after.
create or replace function close_refund_accepted(p_account_id text, p_top_up_id text, p_refund_id text)
returns table (mode text, available_before integer, available_after integer)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_top_up top_ups;
  v_first record;
  v_last record;
begin
  perform app_close_account(p_account_id);
  select * into v_top_up from top_ups t where t.id = p_top_up_id and t.account_id = p_account_id for update;
  if v_top_up.id is null or v_top_up.close_refund_cents is null then
    perform app_raise('ERR_INTERNAL');
  end if;
  perform app_provider_bind_top_up(v_top_up.id);
  select * into v_first from ledger_append(p_account_id, v_top_up.mode, 'refund_to_card', -v_top_up.close_refund_cents,
    null, v_top_up.id, p_refund_id, null);
  v_last := v_first;
  if v_top_up.close_fee_cents > 0 then
    select * into v_last from ledger_append(p_account_id, v_top_up.mode, 'refund_fee', -v_top_up.close_fee_cents,
      null, v_top_up.id, p_refund_id, null);
  end if;
  update top_ups set refunded_cents = refunded_cents + close_refund_cents, close_refund_cents = null, close_fee_cents = null
  where id = v_top_up.id;
  perform app_audit('AUDIT_REFUND_TO_CARD', 'top_up', v_top_up.id, p_account_id, v_top_up.mode,
    jsonb_build_object('refund_id', p_refund_id, 'amount_cents', v_top_up.close_refund_cents, 'fee_cents', v_top_up.close_fee_cents));
  return query select v_top_up.mode, v_first.available_before, v_last.available_after;
end
$$;

-- Stripe refused the pending refund at once (a 4xx no retry changes, such
-- as a charge past its refund window): no refund_to_card; the amount, and
-- the fee that was to be kept with it, are owed by hand. The top-up counts
-- as refunded, so close moves on to the next.
create or replace function close_refund_refused(p_account_id text, p_top_up_id text, p_http_status integer) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_top_up top_ups;
begin
  perform app_close_account(p_account_id);
  select * into v_top_up from top_ups t where t.id = p_top_up_id and t.account_id = p_account_id for update;
  if v_top_up.id is null or v_top_up.close_refund_cents is null then
    perform app_raise('ERR_INTERNAL');
  end if;
  perform app_close_balance(p_account_id, v_top_up.mode);
  update top_ups set refunded_cents = refunded_cents + close_refund_cents, close_refund_cents = null, close_fee_cents = null
  where id = v_top_up.id;
  perform app_close_owe(p_account_id, v_top_up.mode, v_top_up.close_refund_cents + v_top_up.close_fee_cents, v_top_up.id);
  perform app_audit('AUDIT_REFUND_REFUSED', 'top_up', v_top_up.id, p_account_id, v_top_up.mode,
    jsonb_build_object('http_status', p_http_status));
  return v_top_up.mode;
end
$$;

-- The close completes once nothing is left to cancel or refund: closed
-- and closed_at, returned for the caller's deadline markers. Null when
-- the account was already closed (a later run for late money). Requests
-- still in flight do not hold it.
create or replace function close_account_finish(p_account_id text) returns timestamptz
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_account accounts := app_close_account(p_account_id);
begin
  if v_account.close_state = 'closed' then
    return null;
  end if;
  perform app_close_balance(p_account_id, 'live');
  perform app_close_balance(p_account_id, 'test');
  if exists (select 1 from account_balances b where b.account_id = p_account_id and b.available_cents > 0)
    or exists (select 1 from top_ups t where t.account_id = p_account_id and t.close_refund_cents is not null)
    or exists (select 1 from requests r where r.account_id = p_account_id
      and (r.status = 'requires_action' or (r.status = 'awaiting_signer' and r.status_detail is distinct from 'printing'))) then
    perform app_raise('ERR_INTERNAL');
  end if;
  update accounts set close_state = 'closed', closed_at = app_now() where id = p_account_id;
  perform app_audit('AUDIT_ACCOUNT_CLOSED', 'account', p_account_id, p_account_id, null, '{}'::jsonb);
  return app_now();
end
$$;

grant execute on function close_account_state(text), close_cancelable_next(text), close_refund_next(text, text),
  close_refund_choose(text, text, text, integer), close_refund_accepted(text, text, text), close_refund_refused(text, text, integer),
  close_account_finish(text) to pfp_provider;

-- Exports, as the signed-in account user, of the session's mode. The row
-- is written before the object, so the deadlines Worker deletes whatever
-- was stored a day after creation, whether or not the export finished.
create or replace function account_export_begin()
returns table (id text, object_key text, created_at timestamptz, delete_due timestamptz)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_account text := app_current_account_id();
  v_mode text := app_current_mode();
  v_id text := 'exp_' || replace(gen_random_uuid()::text, '-', '');
  v_key text;
begin
  if app_current_session_id() is null or v_account is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  v_key := 'exports/' || v_account || '/' || v_mode || '/' || v_id || '.ndjson';
  insert into account_exports (id, account_id, mode, status, object_key, created_at, delete_due)
  values (v_id, v_account, v_mode, 'building', v_key, app_now(), app_now() + interval '1 day');
  return query select v_id, v_key, app_now(), app_now() + interval '1 day';
end
$$;

-- How the export ended: ready with its size, too_large, or failed (after
-- its retry), which is audited as export_failed. Close never waits on it.
create or replace function account_export_end(p_id text, p_status text, p_size_bytes integer) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if p_status not in ('ready', 'failed', 'too_large') then
    perform app_raise('ERR_INTERNAL');
  end if;
  update account_exports e set status = p_status, completed_at = app_now(), size_bytes = case when p_status = 'ready' then p_size_bytes end
  where e.id = p_id and e.account_id = app_current_account_id() and e.mode = app_current_mode()
    and app_current_session_id() is not null and e.status = 'building';
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform app_audit(case when p_status = 'ready' then 'AUDIT_ACCOUNT_EXPORTED' else 'AUDIT_ACCOUNT_EXPORT_FAILED' end,
    'account_export', p_id, app_current_account_id(), app_current_mode(), jsonb_build_object('status', p_status));
end
$$;

grant execute on function account_close_begin(), account_export_begin(), account_export_end(text, text, integer) to pfp_app;
grant select on account_exports to pfp_app;
