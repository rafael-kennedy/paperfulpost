-- The only doors for the unauthenticated signer and files routes
-- (pfp_public). A token reaches the database only as the argument here,
-- never as a setting, so a signer credential cannot widen to its account
-- (R2-2). Each returns one request's fields or nothing. Unit 3 adds the
-- display fields the signer page needs.

-- Plan 0006's lifetime rule (R3-1): a link is live only while the request
-- waits on its signer or has just received pages, before expires_at, and,
-- in test mode, for 24 hours from issue (decision A4). Rotated links,
-- deleted data, closed accounts and every other status resolve to nothing.
create or replace function app_request_links_live(p_request requests) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_request.data_deleted_at is null
    and (p_request.status in ('awaiting_signer', 'requires_action')
      or (p_request.status = 'processing' and p_request.status_detail = 'received'))
    and p_request.expires_at > app_now()
    and (p_request.mode = 'live' or coalesce(p_request.links_issued_at > app_now() - interval '24 hours', false))
    and exists (select 1 from accounts a where a.id = p_request.account_id and a.closed_at is null)
$$;

create or replace function signer_resolve(p_token_hmac text)
returns table (
  request_id text, account_id text, mode text, status text, status_detail text, page_count integer,
  expires_at timestamptz, data_key_wrapped text, key_version integer, support_contact text, embed_origins text[]
)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.account_id, r.mode, r.status, r.status_detail, r.page_count, r.expires_at, r.data_key_wrapped, r.key_version,
    a.support_contact,
    array(select e.origin from embed_origins e where e.account_id = r.account_id and e.mode = r.mode order by e.origin)
  from requests r
  join accounts a on a.id = r.account_id
  where r.signer_token_hmac = p_token_hmac and app_request_links_live(r)
$$;

create or replace function pdf_resolve(p_token_hmac text)
returns table (request_id text, account_id text, mode text, stamped_object_key text, data_key_wrapped text, key_version integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.account_id, r.mode, r.stamped_object_key, r.data_key_wrapped, r.key_version
  from requests r
  where r.pdf_token_hmac = p_token_hmac and r.stamped_object_key is not null and app_request_links_live(r)
$$;

grant execute on function signer_resolve(text), pdf_resolve(text) to pfp_public;
