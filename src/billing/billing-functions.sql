-- The ledger, its cached balance and the spend counters. Money moves only
-- through ledger_append; no role may edit a ledger row, and only pfp_purge
-- may remove one, 7 years after it was written (its policies, in
-- src/deadlines/retention-functions.sql, also keep entries of a request
-- under legal hold). The cached balance is not moved by a purge.

create or replace function app_ledger_append_only() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' and app_caller_has_role('pfp_purge') and old.created_at + interval '7 years' <= app_now() then
    return old;
  end if;
  perform app_raise('ERR_INTERNAL');
  return null;
end
$$;

create trigger ledger_entries_append_only before update or delete on ledger_entries
  for each row execute function app_ledger_append_only();

-- Appends one entry and moves the cached available balance by its effect
-- (its cents, or nothing for settle), holding the account_balances row
-- for update, so two spends of one account serialize here. A live charge
-- that would take available below zero raises ERR_INSUFFICIENT_BALANCE;
-- test mode never refuses, because test mode is free. An entry whose
-- (kind, provider_object_id) is already in the ledger is returned again
-- and changes nothing, so a retried provider path writes once. A credit
-- to a closed account also writes a close_account task row, whose ID is
-- returned for the caller to send after commit, so late money goes back
-- to the card; refund_to_card_failed does not, because the provider path
-- writes its refund_owed in the same transaction and nothing is left to
-- refund.
-- A charge for a frozen account raises ERR_ACCOUNT_FROZEN in either mode,
-- and a live charge for an account not past the go-live gate ERR_LIVE_NOT_READY
-- (src/legal/legal-functions.sql); the owner arranging state in tests and
-- the seed passes, as it passes RLS. Other kinds are never refused for
-- either, so refunds, settles and credits always land.
-- pfp_app appends only charge entries of a request in its own account and
-- mode, and refund and settle entries only through request_charges_ledger,
-- so no API path can credit a balance without a charge line moving. Other callers are definer functions of the
-- provider, close and admin paths, which resolve the account themselves.
create or replace function ledger_append(
  p_account_id text, p_mode text, p_kind text, p_cents integer,
  p_request_id text, p_top_up_id text, p_provider_object_id text, p_reason text
) returns table (entry_id text, available_before integer, available_after integer, close_task_id uuid)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_balance account_balances;
  v_existing ledger_entries;
  v_effect integer := case when p_kind = 'settle' then 0 else p_cents end;
  v_id text := 'le_' || replace(gen_random_uuid()::text, '-', '');
  v_task uuid;
begin
  if app_caller_has_role('pfp_app') then
    if p_account_id is distinct from app_current_account_id() or p_mode is distinct from app_current_mode() then
      perform app_raise('ERR_NOT_FOUND');
    end if;
    if not (p_kind = 'charge' or (p_kind in ('refund', 'settle') and pg_trigger_depth() > 0))
      or p_top_up_id is not null or p_provider_object_id is not null then
      perform app_raise('ERR_INTERNAL');
    end if;
  end if;
  if p_kind = 'charge' and not app_caller_is_superuser() then
    if app_account_frozen(p_account_id) then
      perform app_raise('ERR_ACCOUNT_FROZEN');
    end if;
    if p_mode = 'live' and not app_live_ready(p_account_id) then
      perform app_raise('ERR_LIVE_NOT_READY');
    end if;
  end if;
  if p_request_id is not null and not exists (
    select 1 from requests where id = p_request_id and account_id = p_account_id and mode = p_mode
  ) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if p_top_up_id is not null and not exists (
    select 1 from top_ups where id = p_top_up_id and account_id = p_account_id and mode = p_mode
  ) then
    perform app_raise('ERR_NOT_FOUND');
  end if;

  insert into account_balances (account_id, mode, available_cents, updated_at)
  values (p_account_id, p_mode, 0, app_now())
  on conflict (account_id, mode) do nothing;
  select * into v_balance from account_balances b where b.account_id = p_account_id and b.mode = p_mode for update;

  if p_provider_object_id is not null then
    select * into v_existing from ledger_entries e where e.kind = p_kind and e.provider_object_id = p_provider_object_id;
    if found then
      if v_existing.account_id <> p_account_id or v_existing.mode <> p_mode or v_existing.cents <> p_cents then
        perform app_raise('ERR_INTERNAL');
      end if;
      return query select v_existing.id, v_balance.available_cents, v_balance.available_cents, null::uuid;
      return;
    end if;
  end if;

  if p_kind = 'charge' and p_mode = 'live' and v_balance.available_cents + v_effect < 0 then
    perform app_raise('ERR_INSUFFICIENT_BALANCE');
  end if;

  insert into ledger_entries (id, account_id, mode, kind, cents, request_id, top_up_id, provider_object_id, reason, created_at)
  values (v_id, p_account_id, p_mode, p_kind, p_cents, p_request_id, p_top_up_id, p_provider_object_id, p_reason, app_now());
  update account_balances b set available_cents = b.available_cents + v_effect, updated_at = app_now()
  where b.account_id = p_account_id and b.mode = p_mode;

  if v_effect > 0 and p_kind <> 'refund_to_card_failed'
    and exists (select 1 from accounts a where a.id = p_account_id and a.close_state = 'closed') then
    insert into task_outbox (account_id, mode, task, subject_id, created_at, enqueued_at)
    values (p_account_id, p_mode, 'close_account', p_account_id, app_now(), app_now())
    returning id into v_task;
  end if;
  return query select v_id, v_balance.available_cents, v_balance.available_cents + v_effect, v_task;
end
$$;

-- The ledger side of a charged line leaving refundable: a settle entry
-- when it settles, a refund entry when it is refunded, each for the line's
-- cents and naming the line, through ledger_append (which locks the
-- balance after the request row the transition already holds). Every role
-- that settles or refunds a line (the API, the intake, staff, the provider
-- paths) therefore moves the ledger in the same transaction. A line that
-- leaves settled or refunded, or whose cents change, raises: the ledger
-- has already counted it. Other updates (a test moving rows to live) pass.
create or replace function app_request_charge_ledger() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.state = new.state and old.cents = new.cents then
    return new;
  end if;
  if old.state <> 'refundable' or old.cents <> new.cents then
    perform app_raise('ERR_INTERNAL');
  end if;
  if new.cents > 0 then
    perform ledger_append(new.account_id, new.mode, case new.state when 'settled' then 'settle' else 'refund' end, new.cents,
      new.request_id, null, null, new.line);
  end if;
  return new;
end
$$;

create trigger request_charges_ledger after update on request_charges
  for each row execute function app_request_charge_ledger();

-- Takes one slot of a spend budget: the account's share (where the
-- budget has one) and the global cap, both or neither. Months and days are
-- UTC. Answers whether the slot was taken, which cap refused it
-- ('account' or 'global'), and whether this take reached the global alert
-- point (letters_alert_at for letters, 80% of the cap otherwise), so the
-- caller alerts exactly once a period. A slot taken inside a transaction
-- that does not commit is given back with it.
-- pfp_app takes slots only for its own account and mode.
create or replace function spend_counter_take(p_kind text, p_account_id text, p_mode text)
returns table (taken boolean, refused_by text, alert_due boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_settings platform_settings;
  v_now timestamptz := app_now();
  v_month timestamptz := date_trunc('month', v_now at time zone 'UTC') at time zone 'UTC';
  v_day timestamptz := date_trunc('day', v_now at time zone 'UTC') at time zone 'UTC';
  v_global_period timestamptz;
  v_global_limit integer;
  v_alert_at integer;
  v_account_counter text;
  v_account_limit integer;
  v_used integer;
begin
  if app_caller_has_role('pfp_app')
    and (p_account_id is distinct from app_current_account_id() or p_mode is distinct from app_current_mode()) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  select * into v_settings from platform_settings where id = 1;
  case p_kind
    when 'letter' then
      v_global_period := v_month; v_global_limit := v_settings.letters_monthly_global; v_alert_at := v_settings.letters_alert_at;
      v_account_counter := 'letter'; v_account_limit := v_settings.letters_monthly_account;
    when 'verification' then
      v_global_period := v_month; v_global_limit := v_settings.verifications_monthly_global;
      v_account_counter := 'verification'; v_account_limit := v_settings.verifications_monthly_account;
    when 'auth_email' then
      v_global_period := v_day; v_global_limit := v_settings.auth_emails_daily_global;
    when 'signer_email' then
      v_global_period := v_day; v_global_limit := v_settings.signer_emails_daily_global;
      v_account_counter := 'signer_email_' || p_mode;
      v_account_limit := case p_mode
        when 'live' then v_settings.signer_emails_monthly_account_live
        when 'test' then v_settings.signer_emails_monthly_account_test
      end;
    else
      perform app_raise('ERR_INTERNAL');
  end case;
  if v_account_counter is not null and (p_account_id is null or v_account_limit is null) then
    perform app_raise('ERR_INTERNAL');
  end if;
  v_alert_at := coalesce(v_alert_at, ceil(v_global_limit * 0.8)::integer);

  begin
    if v_account_counter is not null then
      v_used := null;
      if v_account_limit > 0 then
        insert into spend_counters as c (counter, account_id, period_start, used) values (v_account_counter, p_account_id, v_month, 1)
        on conflict (counter, account_id, period_start) do update set used = c.used + 1 where c.used < v_account_limit
        returning c.used into v_used;
      end if;
      if v_used is null then
        raise exception using errcode = 'P0001', message = 'account';
      end if;
    end if;
    v_used := null;
    if v_global_limit > 0 then
      insert into spend_counters as c (counter, account_id, period_start, used) values (p_kind, '*', v_global_period, 1)
      on conflict (counter, account_id, period_start) do update set used = c.used + 1 where c.used < v_global_limit
      returning c.used into v_used;
    end if;
    if v_used is null then
      raise exception using errcode = 'P0001', message = 'global';
    end if;
  exception when raise_exception then
    return query select false, sqlerrm, false;
    return;
  end;
  return query select true, null::text, v_used = v_alert_at;
end
$$;

grant execute on function ledger_append(text, text, text, integer, text, text, text, text), spend_counter_take(text, text, text) to pfp_app;
