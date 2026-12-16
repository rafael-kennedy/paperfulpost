-- The only doors for the unauthenticated signer and files routes
-- (pfp_public). A token reaches the database only as the argument here,
-- never as a setting, so a signer credential cannot widen to its account
-- (R2-2). Each returns one request's fields or nothing. Unit 3 adds the
-- display fields the signer page needs (account name, stamped object),
-- the frame origins of the signer page, and the 5-minute download link's
-- re-check.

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

-- Unit 3 widened its result; a function's result type cannot be replaced.
drop function if exists signer_resolve(text);
create or replace function signer_resolve(p_token_hmac text)
returns table (
  request_id text, account_id text, mode text, status text, status_detail text, page_count integer,
  expires_at timestamptz, data_key_wrapped text, key_version integer, support_contact text, embed_origins text[],
  account_name text, stamped_object_key text
)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.account_id, r.mode, r.status, r.status_detail, r.page_count, r.expires_at, r.data_key_wrapped, r.key_version,
    a.support_contact,
    array(select e.origin from embed_origins e where e.account_id = r.account_id and e.mode = r.mode order by e.origin),
    a.name, r.stamped_object_key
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

-- The origins that may frame the signer page of a request (unit 3): its
-- account's stored embed origins of the request's mode, while its links
-- are live, else none. The page is served before its script can send the
-- token, so it is found by the request ID in the signer URL's path, which
-- is not a secret; it reveals only the origins, which the framing sites
-- show anyway.
create or replace function signer_frame_origins(p_request_id text) returns text[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select array(select e.origin from embed_origins e where e.account_id = r.account_id and e.mode = r.mode order by e.origin)
    from requests r where r.id = p_request_id and app_request_links_live(r)
  ), '{}'::text[])
$$;

-- The 5-minute download link's object, re-checked at download (unit 3):
-- the link is signed, but revocation must still hold inside its 5
-- minutes, so it resolves only while the request's links are live and
-- the object is still its stamped PDF.
create or replace function files_resolve_download(p_request_id text, p_object_key text)
returns table (request_id text, account_id text, mode text, stamped_object_key text, data_key_wrapped text, key_version integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.account_id, r.mode, r.stamped_object_key, r.data_key_wrapped, r.key_version
  from requests r
  where r.id = p_request_id and r.stamped_object_key = p_object_key and app_request_links_live(r)
$$;

grant execute on function signer_resolve(text), pdf_resolve(text), signer_frame_origins(text), files_resolve_download(text, text) to pfp_public;
