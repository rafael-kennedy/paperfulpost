-- Reads and writes for pfp_app. Every caller-data table carries
-- account_id and mode, and its one pfp_app policy compares both with the
-- identity derived from pfp.api_key. The database catalog test fails if a
-- table with those columns lacks this policy. Writes beyond these grants go
-- through named functions.

do $$
declare
  t text;
begin
  foreach t in array array[
    'api_keys', 'embed_origins', 'requests', 'signature_fields', 'page_codes', 'files', 'events', 'event_outbox',
    'webhook_endpoints', 'webhook_deliveries', 'idempotency_keys', 'custody_events', 'request_charges',
    'metadata_index', 'request_logs', 'ledger_entries', 'account_balances', 'top_ups', 'outbound_events', 'task_outbox',
    'attestations', 'receipts', 'receipt_addenda', 'originals', 'account_exports', 'postal_events'
  ] loop
    execute format(
      'create policy account_mode_isolation on %I to pfp_app
         using (account_id = app_current_account_id() and mode = app_current_mode())
         with check (account_id = app_current_account_id() and mode = app_current_mode())', t);
  end loop;
end
$$;

-- An account row has no mode; a key of either mode reads its own account.
grant select on accounts to pfp_app;
create policy own_account_select on accounts for select to pfp_app using (id = app_current_account_id());

-- Account rows without a mode: the account's one user and its legal
-- acceptances, readable by either mode's identity.
create policy own_account_select on account_users for select to pfp_app using (account_id = app_current_account_id());
create policy own_account_select on legal_acceptances for select to pfp_app using (account_id = app_current_account_id());

-- Prices and published legal documents are not account data.
grant select on legal_documents to pfp_app;
create policy legal_documents_select on legal_documents for select to pfp_app using (true);

grant select on price_list to pfp_app;
create policy price_list_select on price_list for select to pfp_app using (true);

-- Key HMACs and endpoint secrets are never readable by the API role.
grant select (id, account_id, mode, name, key_hint, created_at, revoked_at) on api_keys to pfp_app;
grant select (id, account_id, mode, url, secret_key_version, payload_style, enabled_events, static_ip, created_at, updated_at, deleted_at,
  data_key_wrapped, key_version, metadata_sealed)
  on webhook_endpoints to pfp_app;
grant insert, update on webhook_endpoints to pfp_app;

grant select on embed_origins, custody_events, webhook_deliveries, attestations, receipts, receipt_addenda, postal_events to pfp_app;
grant select, insert on signature_fields, page_codes, event_outbox, request_logs, task_outbox to pfp_app;
-- Money is read here and written only by definer functions: ledger_append
-- for the ledger and its cached balance, the payment functions for top-ups.
grant select on ledger_entries, account_balances, top_ups, outbound_events, legal_acceptances to pfp_app;
-- The user's credentials (password hash, MFA secret and last step,
-- recovery code HMACs) are never readable by the API role.
grant select (id, account_id, email, email_verified_at, mfa_enabled_at, created_at) on account_users to pfp_app;
-- events.transaction_id is always its default, the writing transaction's ID:
-- a chosen value could sit above the list's horizon forever or below a
-- cursor already handed out.
grant select, insert (id, account_id, mode, type, object_id, request_id, snapshot_sealed, api_version, created_at) on events to pfp_app;
grant select, insert, update on files, request_charges to pfp_app;
grant insert, update on requests to pfp_app;

-- Signer and PDF token HMACs, and the signer link ID's HMAC, are read only
-- by the definer functions behind the public routes.
-- The API writes them on issue and rotation but never reads them, so
-- pfp_app may select every other column.
do $$
begin
  execute (
    select format('grant select (%s) on requests to pfp_app', string_agg(quote_ident(attname), ', ' order by attnum))
    from pg_attribute
    where attrelid = 'public.requests'::regclass and attnum > 0 and not attisdropped
      and attname not in ('signer_token_hmac', 'signer_link_hmac', 'pdf_token_hmac')
  );
end
$$;
grant select, insert, delete on metadata_index to pfp_app;
grant select, insert, update, delete on idempotency_keys to pfp_app;
