-- Top-ups and the Stripe webhook. The dashboard opens a top-up as its
-- session (top_up_create, then top_up_attach_session once Stripe has made
-- the Checkout Session); everything after that comes from Stripe's signed
-- webhook, as pfp_provider, through the stripe_* functions below. Each
-- resolves the account from one top-up row, by its ID or its payment
-- intent, so no caller key is needed and no other account is reachable.
--
-- Test mode touches only the test-mode ledger and top-up: no freeze, no
-- lost mark. The caller (src/payments/apply-stripe-event.ts) puts the
-- lost dispute's deadline marker and sends alerts for live mode only.

-- The top-up a provider transaction works on: the stripe_* function that
-- resolved it binds it here, and the provider's policies below scope its
-- event writes (balance.low) to that top-up's account and mode. The
-- setting is an asserted ID, not a credential, so it counts only for
-- pfp_provider, whose requests arrive only after the Stripe signature
-- check.
create or replace function app_current_provider_top_up_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select t.id from top_ups t
  where app_caller_has_role('pfp_provider') and t.id = nullif(current_setting('pfp.provider_top_up', true), '')
$$;

create or replace function app_current_provider_account_id() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select t.account_id from top_ups t where t.id = app_current_provider_top_up_id()
$$;

create or replace function app_current_provider_mode() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select t.mode from top_ups t where t.id = app_current_provider_top_up_id()
$$;

create or replace function app_provider_bind_top_up(p_top_up_id text) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  select set_config('pfp.provider_top_up', p_top_up_id, true)
$$;

-- A paid top-up of this mode, locked, by the payment intent Stripe names
-- on disputes and refunds, bound for the transaction's event writes. Its
-- ID, or null.
create or replace function app_provider_top_up_by_intent(p_mode text, p_payment_intent_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id text;
begin
  select t.id into v_id from top_ups t
  where t.payment_intent_id = p_payment_intent_id and t.mode = p_mode and t.status = 'paid'
  for update;
  if v_id is not null then
    perform app_provider_bind_top_up(v_id);
  end if;
  return v_id;
end
$$;

-- Opens a top-up for the signed-in account user, in the session's mode,
-- for an amount within the platform's bounds. Sessions only: a top-up is
-- paid on Stripe's page, which an API key has no use for. A frozen
-- account is refused by the top_ups insert trigger (ERR_ACCOUNT_FROZEN).
create or replace function top_up_create(p_amount_cents integer) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_settings platform_settings;
  v_id text := 'tu_' || replace(gen_random_uuid()::text, '-', '');
begin
  if app_current_session_id() is null or app_current_account_id() is null then
    perform app_raise('ERR_NOT_SIGNED_IN');
  end if;
  select * into v_settings from platform_settings where id = 1;
  if p_amount_cents is null or p_amount_cents < v_settings.top_up_minimum_cents or p_amount_cents > v_settings.top_up_maximum_cents then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  insert into top_ups (id, account_id, mode, amount_cents, status, created_at)
  values (v_id, app_current_account_id(), app_current_mode(), p_amount_cents, 'pending', app_now());
  perform app_audit('AUDIT_TOP_UP_CREATED', 'top_up', v_id, app_current_account_id(), app_current_mode(),
    jsonb_build_object('amount_cents', p_amount_cents));
  return v_id;
end
$$;

-- Records the Checkout Session Stripe made for the session's own pending
-- top-up. The webhook may have recorded the same ID first.
create or replace function top_up_attach_session(p_top_up_id text, p_checkout_session_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update top_ups t set checkout_session_id = p_checkout_session_id
  where t.id = p_top_up_id and t.account_id = app_current_account_id() and t.mode = app_current_mode()
    and app_current_session_id() is not null
    and (t.checkout_session_id is null or t.checkout_session_id = p_checkout_session_id);
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
end
$$;

-- Claims a Stripe event ID for this transaction: false when it was already
-- handled, so a redelivered event changes nothing. The claim rolls back
-- with the work if the work fails, and Stripe's retry runs it again.
create or replace function stripe_event_claim(p_event_id text, p_type text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  insert into provider_events (provider, event_id, type, received_at)
  values ('stripe', p_event_id, p_type, app_now())
  on conflict (provider, event_id) do nothing;
  return found;
end
$$;

-- checkout.session.completed, paid: the top-up named by the session's
-- client_reference_id is credited with one top_up entry keyed by the
-- session ID. A session other than the one recorded, a currency other
-- than usd or an amount other than the top-up's credits nothing. On a
-- closed account ledger_append writes the close_account task, so the
-- money goes back to the card.
create or replace function stripe_checkout_completed(
  p_mode text, p_top_up_id text, p_checkout_session_id text, p_payment_intent_id text, p_amount_cents integer, p_currency text
) returns table (outcome text, account_id text, available_before integer, available_after integer)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_top_up top_ups;
  v_entry record;
begin
  select * into v_top_up from top_ups t where t.id = p_top_up_id and t.mode = p_mode for update;
  if v_top_up.id is null then
    return query select 'unknown_top_up', null::text, null::integer, null::integer;
    return;
  end if;
  if v_top_up.checkout_session_id is not null and v_top_up.checkout_session_id <> p_checkout_session_id then
    return query select 'session_mismatch', v_top_up.account_id, null::integer, null::integer;
    return;
  end if;
  if p_currency is distinct from 'usd' or p_amount_cents is distinct from v_top_up.amount_cents then
    return query select 'amount_mismatch', v_top_up.account_id, null::integer, null::integer;
    return;
  end if;
  if v_top_up.status = 'paid' then
    return query select 'duplicate', v_top_up.account_id, null::integer, null::integer;
    return;
  end if;
  perform app_provider_bind_top_up(v_top_up.id);
  update top_ups t set status = 'paid', paid_at = app_now(), payment_intent_id = p_payment_intent_id,
    checkout_session_id = p_checkout_session_id
  where t.id = v_top_up.id;
  select * into v_entry from ledger_append(v_top_up.account_id, v_top_up.mode, 'top_up', v_top_up.amount_cents,
    null, v_top_up.id, p_checkout_session_id, null);
  perform app_audit('AUDIT_TOP_UP_PAID', 'top_up', v_top_up.id, v_top_up.account_id, v_top_up.mode,
    jsonb_build_object('amount_cents', v_top_up.amount_cents));
  return query select 'credited', v_top_up.account_id, v_entry.available_before, v_entry.available_after;
end
$$;

-- checkout.session.expired: the pending top-up will never be paid.
create or replace function stripe_checkout_expired(p_mode text, p_top_up_id text, p_checkout_session_id text) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  update top_ups t set status = 'expired'
  where t.id = p_top_up_id and t.mode = p_mode and t.status = 'pending'
    and (t.checkout_session_id is null or t.checkout_session_id = p_checkout_session_id)
$$;

-- charge.dispute.created, a chargeback or an inquiry: the top-up is marked
-- open and, in live mode, the dispute freezes the account through its own
-- account_freezes row. A dispute whose row exists already (opened, or
-- closed before this event arrived) changes nothing there. No ledger
-- entry: money moves only on funds_withdrawn.
create or replace function stripe_dispute_created(p_mode text, p_payment_intent_id text, p_dispute_id text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_top_up top_ups;
begin
  select * into v_top_up from top_ups t where t.id = app_provider_top_up_by_intent(p_mode, p_payment_intent_id);
  if v_top_up.id is null then
    return 'unknown_payment';
  end if;
  update top_ups t set dispute_status = 'open' where t.id = v_top_up.id and t.dispute_status is null;
  if p_mode = 'live' then
    perform account_freeze(v_top_up.account_id, 'dispute', p_dispute_id);
  end if;
  perform app_audit('AUDIT_TOP_UP_DISPUTE', 'top_up', v_top_up.id, v_top_up.account_id, p_mode,
    jsonb_build_object('dispute_id', p_dispute_id, 'status', 'open'));
  return 'opened';
end
$$;

-- One balance transaction of a dispute, as Stripe moved it: a withdrawal
-- (amount below zero) writes dispute for its amount and dispute_fee for its
-- fee; a reinstatement writes dispute_reversal for its net. Each is keyed
-- by the balance transaction's ID, so the ledger matches Stripe whatever
-- the event order and however often an event arrives. Returns one row per
-- entry appended (a repeat appends nothing new and moves nothing).
create or replace function stripe_dispute_funds(
  p_mode text, p_payment_intent_id text, p_balance_transaction_id text, p_amount_cents integer, p_fee_cents integer, p_currency text
) returns table (outcome text, account_id text, kind text, available_before integer, available_after integer)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_top_up top_ups;
  v_entry record;
begin
  select * into v_top_up from top_ups t where t.id = app_provider_top_up_by_intent(p_mode, p_payment_intent_id);
  if v_top_up.id is null then
    return query select 'unknown_payment', null::text, null::text, null::integer, null::integer;
    return;
  end if;
  if p_currency is distinct from 'usd' then
    return query select 'currency_mismatch', v_top_up.account_id, null::text, null::integer, null::integer;
    return;
  end if;
  if p_amount_cents < 0 then
    select * into v_entry from ledger_append(v_top_up.account_id, p_mode, 'dispute', p_amount_cents, null, v_top_up.id, p_balance_transaction_id, null);
    return query select 'recorded', v_top_up.account_id, 'dispute', v_entry.available_before, v_entry.available_after;
    if p_fee_cents > 0 then
      select * into v_entry from ledger_append(v_top_up.account_id, p_mode, 'dispute_fee', -p_fee_cents, null, v_top_up.id, p_balance_transaction_id, null);
      return query select 'recorded', v_top_up.account_id, 'dispute_fee', v_entry.available_before, v_entry.available_after;
    end if;
  elsif p_amount_cents - p_fee_cents > 0 then
    select * into v_entry from ledger_append(v_top_up.account_id, p_mode, 'dispute_reversal', p_amount_cents - p_fee_cents,
      null, v_top_up.id, p_balance_transaction_id, null);
    return query select 'recorded', v_top_up.account_id, 'dispute_reversal', v_entry.available_before, v_entry.available_after;
  end if;
end
$$;

-- charge.dispute.closed. won or warning_closed (an inquiry that ended):
-- the top-up records it and, in live mode, only this dispute's freeze row
-- is cleared (opened first if the created event never came, so a late
-- created event cannot freeze again); any other open row keeps the
-- account frozen. lost: the dispute entries stay, the top-up records it
-- and, in live mode, the row gets lost_at and stays open for good.
-- Returns 'lost' for the caller to put the 30-day deadline marker.
create or replace function stripe_dispute_closed(p_mode text, p_payment_intent_id text, p_dispute_id text, p_status text) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_top_up top_ups;
begin
  select * into v_top_up from top_ups t where t.id = app_provider_top_up_by_intent(p_mode, p_payment_intent_id);
  if v_top_up.id is null then
    return 'unknown_payment';
  end if;
  if p_status not in ('won', 'warning_closed', 'lost') then
    return 'ignored';
  end if;
  update top_ups t set dispute_status = p_status where t.id = v_top_up.id;
  perform app_audit('AUDIT_TOP_UP_DISPUTE', 'top_up', v_top_up.id, v_top_up.account_id, p_mode,
    jsonb_build_object('dispute_id', p_dispute_id, 'status', p_status));
  if p_status = 'lost' then
    if p_mode = 'live' then
      perform account_freeze_mark_lost(v_top_up.account_id, p_dispute_id);
    end if;
    return 'lost';
  end if;
  if p_mode = 'live' then
    perform account_freeze(v_top_up.account_id, 'dispute', p_dispute_id);
    if not exists (select 1 from account_freezes f where f.dispute_id = p_dispute_id and f.lost_at is not null) then
      perform account_unfreeze(v_top_up.account_id, 'dispute', p_dispute_id);
    end if;
  end if;
  return 'closed';
end
$$;

-- charge.refund.updated. A refund of ours is one whose ID a refund_to_card
-- entry holds. When it failed, refund_to_card_failed gives the amount back
-- and refund_owed takes it again in the same transaction, so available
-- stays where close left it and the staff admin repays it by hand (live
-- mode; the caller alerts). A refund Stripe names as ours (metadata) but
-- the ledger does not yet hold raises, so Stripe retries once close has
-- written it. Any other refund is 'not_ours': made outside close.
create or replace function stripe_refund_updated(
  p_mode text, p_refund_id text, p_status text, p_amount_cents integer, p_currency text, p_ours boolean
) returns table (outcome text, account_id text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_refund ledger_entries;
begin
  select * into v_refund from ledger_entries e where e.kind = 'refund_to_card' and e.provider_object_id = p_refund_id and e.mode = p_mode;
  if v_refund.id is null then
    if p_ours and p_status = 'failed' then
      perform app_raise('ERR_INTERNAL');
    end if;
    return query select case when p_ours then 'ignored' else 'not_ours' end, null::text;
    return;
  end if;
  if p_status is distinct from 'failed' then
    return query select 'ignored', v_refund.account_id;
    return;
  end if;
  if p_currency is distinct from 'usd' or p_amount_cents is distinct from -v_refund.cents then
    return query select 'amount_mismatch', v_refund.account_id;
    return;
  end if;
  if exists (select 1 from ledger_entries e where e.kind = 'refund_owed' and e.provider_object_id = p_refund_id) then
    return query select 'duplicate', v_refund.account_id;
    return;
  end if;
  perform ledger_append(v_refund.account_id, p_mode, 'refund_to_card_failed', -v_refund.cents, null, v_refund.top_up_id, p_refund_id, null);
  perform ledger_append(v_refund.account_id, p_mode, 'refund_owed', v_refund.cents, null, v_refund.top_up_id, p_refund_id, null);
  perform app_audit('AUDIT_REFUND_FAILED', 'top_up', v_refund.top_up_id, v_refund.account_id, p_mode,
    jsonb_build_object('refund_id', p_refund_id, 'amount_cents', -v_refund.cents));
  return query select 'refund_owed', v_refund.account_id;
end
$$;

grant execute on function top_up_create(integer), top_up_attach_session(text, text) to pfp_app;
grant execute on function stripe_event_claim(text, text), stripe_checkout_completed(text, text, text, text, integer, text),
  stripe_checkout_expired(text, text, text), stripe_dispute_created(text, text, text),
  stripe_dispute_funds(text, text, text, integer, integer, text), stripe_dispute_closed(text, text, text, text),
  stripe_refund_updated(text, text, text, integer, text, boolean) to pfp_provider;

-- What recordBalanceLow (src/billing/billing-contract.ts) needs as
-- pfp_provider, for the bound top-up's account and mode only: the
-- account's threshold, and the balance.low event with its outbox row.
grant execute on function app_now(), app_current_provider_account_id(), app_current_provider_mode() to pfp_provider;
grant select (id, low_balance_cents) on accounts to pfp_provider;
create policy provider_top_up_account on accounts for select to pfp_provider using (id = app_current_provider_account_id());
grant select, insert (id, account_id, mode, type, object_id, request_id, snapshot_sealed, api_version, created_at) on events to pfp_provider;
create policy provider_top_up_account on events to pfp_provider
  using (account_id = app_current_provider_account_id() and mode = app_current_provider_mode())
  with check (account_id = app_current_provider_account_id() and mode = app_current_provider_mode() and request_id is null);
grant insert on event_outbox to pfp_provider;
create policy provider_top_up_account on event_outbox for insert to pfp_provider
  with check (account_id = app_current_provider_account_id() and mode = app_current_provider_mode());
