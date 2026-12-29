-- Admin work: staff role grants, account suspension, a staff cancel, legal
-- holds, the unmatched-mail search, the refund_owed list and test
-- accounts, all as staff_* functions that call
-- app_require_staff_role('admin') first; and the production admin
-- command's admin_* functions (pfp_admin, and locally pfp_admin_dev),
-- which set account features and write ledger adjustments.

-- Grants one role to the staff member with this email, creating the row
-- (unbound, to be bound at its first sign-in) when no enabled row has it.
-- Granted to no request role: staff_grant_role calls it for an admin, and
-- pnpm staff:grant as definer_owner with no granter. Answers the staff ID
-- and whether a grant was added (false when the role is already held).
create or replace function app_staff_grant_role(p_email text, p_role text, p_granted_by text)
returns table (staff_id text, granted boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_email text := lower(btrim(p_email));
  v_staff text;
  v_granted boolean;
begin
  if p_role is null or p_role not in ('receiver', 'verifier', 'attester', 'custodian', 'admin')
    or v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' or length(v_email) > 254 then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  select s.id into v_staff from staff s where s.email = v_email and s.disabled_at is null for update;
  if v_staff is null then
    v_staff := 'stf_' || replace(gen_random_uuid()::text, '-', '');
    insert into staff (id, email, created_at) values (v_staff, v_email, app_now());
  end if;
  insert into staff_roles (staff_id, role, granted_by, granted_at) values (v_staff, p_role, p_granted_by, app_now())
  on conflict do nothing;
  v_granted := found;
  if v_granted then
    perform app_audit('AUDIT_STAFF_ROLE_GRANTED', 'staff', v_staff, null, null, jsonb_build_object('role', p_role));
  end if;
  return query select v_staff, v_granted;
end
$$;

-- Every staff member: ID, email, whether a sign-in has bound it, whether
-- it is disabled, and its unrevoked roles.
create or replace function staff_list_members()
returns table (staff_id text, email text, bound boolean, disabled boolean, roles text[])
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('admin');
  return query
    select s.id, s.email, s.access_subject is not null, s.disabled_at is not null,
      array(select g.role from staff_roles g where g.staff_id = s.id and g.revoked_at is null order by g.role)
    from staff s order by s.created_at, s.id limit 500;
end
$$;

create or replace function staff_grant_role(p_email text, p_role text)
returns table (staff_id text, granted boolean)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_admin text := app_require_staff_role('admin');
begin
  return query select * from app_staff_grant_role(p_email, p_role, v_admin);
end
$$;

-- Revokes one role. An admin cannot revoke their own admin role, so the
-- console always keeps the admin who is using it. Answers whether a grant
-- was revoked.
create or replace function staff_revoke_role(p_staff_id text, p_role text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_admin text := app_require_staff_role('admin');
begin
  if p_staff_id = v_admin and p_role = 'admin' then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  update staff_roles g set revoked_at = app_now() where g.staff_id = p_staff_id and g.role = p_role and g.revoked_at is null;
  if not found then
    return false;
  end if;
  perform app_audit('AUDIT_STAFF_ROLE_REVOKED', 'staff', p_staff_id, null, null, jsonb_build_object('role', p_role));
  return true;
end
$$;

-- Clears a staff row's Access subject, so the next sign-in with its email
-- binds again (a member's GitHub account changed). Granted to no request
-- role: staff_clear_subject calls it for an admin, and pnpm staff:grant
-- --rebind as definer_owner, so a sole admin needs nobody else.
create or replace function app_staff_clear_subject(p_staff_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update staff s set access_subject = null where s.id = p_staff_id and s.access_subject is not null;
  if not found then
    return false;
  end if;
  perform app_audit('AUDIT_STAFF_SUBJECT_CLEARED', 'staff', p_staff_id, null, null, '{}'::jsonb);
  return true;
end
$$;

-- An admin clears another member's subject. Their own they clear with
-- pnpm staff:grant --rebind, since a changed one keeps them out.
create or replace function staff_clear_subject(p_staff_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_admin text := app_require_staff_role('admin');
begin
  if p_staff_id = v_admin then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  return app_staff_clear_subject(p_staff_id);
end
$$;

-- Suspension: the account freeze with the literal reason staff_suspension,
-- so no staff path sets or clears a dispute hold. The reason is a code,
-- recorded in the audit event only. Answers whether the hold changed.
create or replace function staff_suspend_account(p_account_id text, p_reason_code text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_changed boolean;
begin
  perform app_require_staff_role('admin');
  if p_reason_code is null or p_reason_code not in ('abuse', 'aup_violation', 'fraud', 'other') then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  v_changed := account_freeze(p_account_id, 'staff_suspension', null);
  if v_changed then
    perform app_audit('AUDIT_STAFF_ACCOUNT_SUSPENDED', 'account', p_account_id, p_account_id, null, jsonb_build_object('reason_code', p_reason_code));
  end if;
  return v_changed;
end
$$;

create or replace function staff_unsuspend_account(p_account_id text) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_changed boolean;
begin
  perform app_require_staff_role('admin');
  v_changed := account_unfreeze(p_account_id, 'staff_suspension', null);
  if v_changed then
    perform app_audit('AUDIT_STAFF_ACCOUNT_UNSUSPENDED', 'account', p_account_id, p_account_id, null, '{}'::jsonb);
  end if;
  return v_changed;
end
$$;

-- Binds one request to an admin's transaction, outside any intake, for the
-- shared transition and the receipt addendum: locks it and writes the
-- audit row that app_current_staff_request_id looks for (this staff
-- member, this transaction), so setting pfp.staff_admin_request alone
-- binds nothing. The caller has checked the admin role.
create or replace function app_staff_admin_bind(p_request_id text, p_purpose text) returns requests
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  select * into v_request from requests r where r.id = p_request_id for update;
  if v_request.id is null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  perform app_audit('AUDIT_STAFF_REQUEST_BOUND', 'request', v_request.id, v_request.account_id, v_request.mode,
    jsonb_build_object('xact', txid_current()::text, 'purpose', p_purpose));
  perform set_config('pfp.staff_admin_request', v_request.id, true);
  return v_request;
end
$$;

-- A staff cancel: binds the request if it may still be canceled (waiting
-- on its signer or on the account, and not a letter Lob may be printing
-- unrecorded, as caller cancel); the Worker then runs the shared
-- transition to canceled.
create or replace function staff_cancel_request_bind(p_request_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  perform app_require_staff_role('admin');
  v_request := app_staff_admin_bind(p_request_id, 'cancel');
  if v_request.status not in ('awaiting_signer', 'requires_action') or app_request_letter_in_flight(v_request) then
    perform app_raise('ERR_REQUEST_NOT_CANCELABLE');
  end if;
end
$$;

-- Sets or releases a legal hold: the paper leaves the shred list, a
-- release needs an admin, and retention skips the request while it is
-- held. A custody entry on the request's chain records the change, with
-- the request bound so the Worker can sign a receipt addendum. Answers
-- whether the hold changed, and the request's mode.
create or replace function staff_set_legal_hold(p_request_id text, p_hold boolean) returns table (changed boolean, mode text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_request requests;
begin
  perform app_require_staff_role('admin');
  if p_hold is null then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  v_request := app_staff_admin_bind(p_request_id, 'legal_hold');
  if v_request.legal_hold = p_hold then
    return query select false, v_request.mode;
    return;
  end if;
  update requests set legal_hold = p_hold where id = v_request.id;
  v_request.legal_hold := p_hold;
  perform app_custody_append_request(v_request, case when p_hold then 'legal_hold.set' else 'legal_hold.released' end, '{}'::jsonb);
  perform app_audit(case when p_hold then 'AUDIT_STAFF_LEGAL_HOLD_SET' else 'AUDIT_STAFF_LEGAL_HOLD_RELEASED' end,
    'request', v_request.id, v_request.account_id, v_request.mode, '{}'::jsonb);
  return query select true, v_request.mode;
end
$$;

-- Unmatched mail: envelopes whose scan matched no page code. An admin
-- claims one (the claim rules of the work list: nobody else holds it and
-- the admin holds no other), may view its upload and envelope image
-- (staff_page_view), searches it, and sends it back to the scan step
-- once the request is known, where a receiver matches it by hint.
create or replace function staff_unmatched_list()
returns table (intake_id text, created_at timestamptz, scan_page_count integer, held boolean, held_by_me boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('admin');
begin
  return query
    select i.id, i.created_at, i.scan_page_count, i.assigned_to is not null, i.assigned_to is not distinct from v_staff
    from intakes i where i.state = 'unmatched' and i.closed_at is null
    order by i.created_at, i.id limit 200;
end
$$;

create or replace function staff_claim_unmatched(p_intake_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_staff text := app_require_staff_role('admin');
  v_intake intakes;
begin
  perform 1 from staff s where s.id = v_staff for update;
  select * into v_intake from intakes i where i.id = p_intake_id for update;
  if v_intake.id is null or v_intake.state <> 'unmatched' or v_intake.closed_at is not null then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  if v_intake.assigned_to = v_staff then
    return;
  end if;
  if v_intake.assigned_to is not null or exists (select 1 from intakes o where o.assigned_to = v_staff) then
    perform app_raise('ERR_STAFF_CLAIM_REFUSED');
  end if;
  update intakes set assigned_to = v_staff, assigned_at = app_now() where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_INTAKE_CLAIMED', 'intake', v_intake.id, null, null, jsonb_build_object('step', 'unmatched'));
end
$$;

-- The unmatched intake, locked, held by the caller.
create or replace function app_unmatched_claimed(p_intake_id text) returns intakes
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes := app_intake_claimed(p_intake_id);
begin
  if v_intake.state <> 'unmatched' then
    perform app_raise('ERR_STAFF_CLAIM_REQUIRED');
  end if;
  return v_intake;
end
$$;

-- Search, step 1: the accounts with a live request awaiting return with
-- this page count, with their wrapped index keys for one vault call. At
-- most 201 rows: the Worker answers too_many_candidates on the 201st
-- rather than search part of them. Audited with the intake.
create or replace function staff_unmatched_candidates(p_intake_id text, p_page_count integer)
returns table (account_id text, index_key_wrapped text, key_version integer)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_count integer := 0;
  v_row record;
begin
  perform app_require_staff_role('admin');
  v_intake := app_unmatched_claimed(p_intake_id);
  if p_page_count is null or p_page_count not between 1 and 50 then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  for v_row in
    select a.id, a.index_key_wrapped, a.index_key_version from accounts a
    where exists (select 1 from requests r where r.account_id = a.id and r.mode = 'live' and r.page_count = p_page_count
      and r.name_hmac is not null and app_request_accepts_return(r))
    order by a.id limit 201
  loop
    v_count := v_count + 1;
    account_id := v_row.id;
    index_key_wrapped := v_row.index_key_wrapped;
    key_version := v_row.index_key_version;
    return next;
  end loop;
  perform app_audit('AUDIT_STAFF_UNMATCHED_SEARCHED', 'intake', v_intake.id, null, null,
    jsonb_build_object('page_count', p_page_count, 'candidates', v_count));
end
$$;

-- Search, step 2: the requests among those candidates whose signer name
-- HMAC is the one the vault computed for their account, at most 10,
-- newest first. Audited with the intake and the result count.
create or replace function staff_unmatched_matches(p_intake_id text, p_page_count integer, p_hmacs jsonb)
returns table (request_id text, account_id text, created_at timestamptz)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
  v_found integer;
begin
  perform app_require_staff_role('admin');
  v_intake := app_unmatched_claimed(p_intake_id);
  if p_page_count is null or p_page_count not between 1 and 50
    or jsonb_typeof(p_hmacs) is distinct from 'array' or jsonb_array_length(p_hmacs) > 200 then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  return query
    select r.id, r.account_id, r.created_at from requests r
    join jsonb_array_elements(p_hmacs) h on h->>'account_id' = r.account_id and h->>'name_hmac' = r.name_hmac
    where r.mode = 'live' and r.page_count = p_page_count and app_request_accepts_return(r)
    order by r.created_at desc, r.id limit 10;
  get diagnostics v_found = row_count;
  perform app_audit('AUDIT_STAFF_UNMATCHED_SEARCHED', 'intake', v_intake.id, null, null,
    jsonb_build_object('page_count', p_page_count, 'results', v_found));
end
$$;

-- Sends the unmatched intake back to the scan step, unclaimed, so a
-- receiver can match its pages by hint with the request ID the search
-- found. Its upload was kept for this.
create or replace function staff_unmatched_reopen(p_intake_id text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_intake intakes;
begin
  perform app_require_staff_role('admin');
  v_intake := app_unmatched_claimed(p_intake_id);
  if v_intake.sources = '[]'::jsonb then
    perform app_raise('ERR_TRANSITION_INVALID');
  end if;
  update intakes set state = 'open', scanned_at = null, assigned_to = null, assigned_at = null where id = v_intake.id;
  perform app_audit('AUDIT_STAFF_UNMATCHED_REOPENED', 'intake', v_intake.id, null, null, '{}'::jsonb);
end
$$;

-- Money owed back by hand: every live refund_owed ledger entry (a refund
-- to card that failed after close), newest first. The entry itself is the
-- task; there is no task table.
create or replace function staff_refund_owed_list()
returns table (entry_id text, account_id text, cents integer, top_up_id text, provider_object_id text, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app_require_staff_role('admin');
  return query
    select e.id, e.account_id, e.cents, e.top_up_id, e.provider_object_id, e.created_at from ledger_entries e
    where e.kind = 'refund_owed' and e.mode = 'live'
    order by e.created_at desc, e.id limit 200;
end
$$;

-- The console's "Create test account": the account with the index key the
-- vault wrapped, and one test key whose HMAC the staff Worker computed.
-- Answers the key's ID.
create or replace function staff_create_test_account(p_account_id text, p_name text, p_index_key_wrapped text, p_key_hmac text, p_key_hint text)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_key text;
begin
  perform app_require_staff_role('admin');
  if p_account_id !~ '^acct_[A-Za-z0-9]{1,64}$' or p_name is null or length(btrim(p_name)) not between 1 and 200 then
    perform app_raise('ERR_INVALID_REQUEST');
  end if;
  perform admin_create_account(p_account_id, btrim(p_name), p_index_key_wrapped);
  v_key := admin_create_api_key(p_account_id, 'test', 'Console', p_key_hmac, p_key_hint);
  perform app_audit('AUDIT_STAFF_TEST_ACCOUNT_CREATED', 'account', p_account_id, p_account_id, 'test', jsonb_build_object('api_key', v_key));
  return v_key;
end
$$;

grant execute on function staff_list_members(), staff_grant_role(text, text), staff_revoke_role(text, text), staff_clear_subject(text),
  staff_suspend_account(text, text), staff_unsuspend_account(text), staff_cancel_request_bind(text), staff_set_legal_hold(text, boolean),
  staff_unmatched_list(), staff_claim_unmatched(text), staff_unmatched_candidates(text, integer), staff_unmatched_matches(text, integer, jsonb),
  staff_unmatched_reopen(text), staff_refund_owed_list(), staff_create_test_account(text, text, text, text, text) to pfp_staff;

-- The production admin command (pnpm admin --production, as pfp_admin)
-- and the local one (pfp_admin_dev). The accounts_audit trigger writes the
-- feature change's audit event.
create or replace function admin_set_account_feature(p_account_id text, p_feature text, p_on boolean) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if p_feature is null or p_feature not in ('traceability', 'email_delivery') or p_on is null then
    perform app_raise('ERR_SETTING_INVALID');
  end if;
  update accounts a set features = case
      when p_on then array(select distinct f from unnest(a.features || p_feature) f order by f)
      else array_remove(a.features, p_feature)
    end
  where a.id = p_account_id and a.closed_at is null;
  if not found then
    perform app_raise('ERR_NOT_FOUND');
  end if;
end
$$;

-- A manual correction of an account's balance, plus or minus, through
-- ledger_append with kind adjustment and a reason code (no free text).
-- At most $10,000 either way per entry. Answers the entry's ID, and the
-- close_account task that money reaching a closed account asks for: no
-- Worker sends it, so pnpm admin opens the task sweep for it.
create or replace function admin_ledger_adjustment(p_account_id text, p_mode text, p_cents integer, p_reason_code text)
returns table (entry_id text, close_task_id uuid)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if p_mode is null or p_mode not in ('test', 'live') or p_cents is null or p_cents = 0 or abs(p_cents) > 1000000
    or p_reason_code is null or p_reason_code not in ('billing_error', 'goodwill', 'processor_fee', 'other') then
    perform app_raise('ERR_SETTING_INVALID');
  end if;
  if not exists (select 1 from accounts a where a.id = p_account_id) then
    perform app_raise('ERR_NOT_FOUND');
  end if;
  select l.entry_id, l.close_task_id into entry_id, close_task_id
  from ledger_append(p_account_id, p_mode, 'adjustment', p_cents, null, null, null, p_reason_code) l;
  perform app_audit('AUDIT_LEDGER_ADJUSTED', 'ledger_entry', entry_id, p_account_id, p_mode, jsonb_build_object('reason_code', p_reason_code));
  return next;
end
$$;

-- Sends a subject's latest task again (docs/runbooks/task-outbox.md):
-- after it dead-lettered, it is marked undispatched and due, so the task
-- sweep sends it once pnpm admin opens it. Both tasks are safe to repeat.
-- Answers the task's ID, or null when the subject has none.
create or replace function admin_task_redrive(p_task text, p_subject_id text) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_task task_outbox;
begin
  if p_task is null or p_task not in ('send_letter', 'close_account') then
    perform app_raise('ERR_SETTING_INVALID');
  end if;
  select * into v_task from task_outbox o where o.task = p_task and o.subject_id = p_subject_id
  order by o.created_at desc, o.id limit 1 for update;
  if v_task.id is null then
    return null;
  end if;
  update task_outbox set dispatched_at = null, enqueued_at = app_now() - interval '1 minute' where id = v_task.id;
  perform app_audit('AUDIT_TASK_REDRIVEN', 'task', v_task.id::text, v_task.account_id, v_task.mode, jsonb_build_object('task', p_task));
  return v_task.id;
end
$$;

grant execute on function admin_set_account_feature(text, text, boolean), admin_ledger_adjustment(text, text, integer, text),
  admin_task_redrive(text, text) to pfp_admin, pfp_admin_dev;
