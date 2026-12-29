-- The only doors for the unauthenticated signer and files routes
-- (pfp_public). A token reaches the database only as the argument here, never
-- as a setting, so a signer credential cannot widen to its account. Each
-- returns one request's fields or nothing. They also return the display
-- fields the signer page needs (account name, stamped object), the frame
-- origins of the signer page, and the 5-minute download link's re-check. The
-- signer URL's path holds a random link ID, not the request ID; it reaches
-- the database only as its HMAC too.

-- The lifetime rule: a link is live only while the request
-- waits on its signer or has just received pages, before expires_at, and,
-- in test mode, for 24 hours from the request's creation,
-- which rotation does not extend. Rotated links,
-- deleted data, closed accounts and every other status resolve to nothing.
create or replace function app_request_links_live(p_request requests) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select p_request.data_deleted_at is null
    and (p_request.status in ('awaiting_signer', 'requires_action')
      or (p_request.status = 'processing' and p_request.status_detail = 'received'))
    and p_request.expires_at > app_now()
    and (p_request.mode = 'live' or p_request.created_at > app_now() - interval '24 hours')
    and exists (select 1 from accounts a where a.id = p_request.account_id and a.closed_at is null)
$$;

-- The current link generation: a short hash of the
-- signer token's HMAC, which every issue and rotation replaces. A 5-minute
-- download link carries it, so rotation ends the links minted before it.
create or replace function app_signer_link_generation(p_request requests) returns text
language sql immutable set search_path = public, pg_temp as $$
  select left(encode(sha256(convert_to(p_request.signer_token_hmac, 'UTF8')), 'hex'), 32)
$$;

-- The signer token and the link ID in the page's path must name the same
-- request, so neither opens another request's page.
create or replace function signer_resolve(p_token_hmac text, p_link_hmac text)
returns table (
  request_id text, mode text, page_count integer, support_contact text, embed_origins text[],
  account_name text, stamped_object_key text, link_generation text
)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.mode, r.page_count,
    a.support_contact,
    array(select e.origin from embed_origins e where e.account_id = r.account_id and e.mode = r.mode order by e.origin),
    a.name, r.stamped_object_key, app_signer_link_generation(r)
  from requests r
  join accounts a on a.id = r.account_id
  where r.signer_token_hmac = p_token_hmac and r.signer_link_hmac = p_link_hmac and app_request_links_live(r)
$$;

-- An incremental request's stamped object is the tail appended to its
-- file's original, so the original's key and wrapped data key come with it; the
-- request resolves only while that original is still stored.
create or replace function pdf_resolve(p_token_hmac text)
returns table (
  request_id text, account_id text, mode text, stamped_object_key text, data_key_wrapped text, key_version integer,
  stamped_layout text, file_id text, file_object_key text, file_data_key_wrapped text, file_key_version integer
)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.account_id, r.mode, r.stamped_object_key, r.data_key_wrapped, r.key_version,
    r.stamped_layout, f.id, f.object_key, f.data_key_wrapped, f.key_version
  from requests r
  left join files f on f.id = r.file_id and f.account_id = r.account_id and f.mode = r.mode
  where r.pdf_token_hmac = p_token_hmac and r.stamped_object_key is not null and app_request_links_live(r)
    and (r.stamped_layout = 'whole' or (f.object_key is not null and f.data_key_wrapped is not null))
$$;

-- The origins that may frame the signer page: its request's
-- account's stored embed origins of the request's mode, while its links
-- are live, else none. The page is served before its script can send the
-- token, so it is found by the HMAC of the random link ID in the signer
-- URL's path, which is rotated with the tokens. A
-- request ID, which is not a secret, finds nothing here.
create or replace function signer_frame_origins(p_link_hmac text) returns text[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select array(select e.origin from embed_origins e where e.account_id = r.account_id and e.mode = r.mode order by e.origin)
    from requests r where r.signer_link_hmac = p_link_hmac and app_request_links_live(r)
  ), '{}'::text[])
$$;

-- The 5-minute download link's object, re-checked at download:
-- the link is signed, but revocation must still hold inside its 5
-- minutes, so it resolves only while the request's links are live, the
-- object is still its stamped PDF, and the link was minted under the
-- current signer token, so rotation ends it too.
create or replace function files_resolve_download(p_request_id text, p_object_key text, p_generation text)
returns table (
  request_id text, account_id text, mode text, stamped_object_key text, data_key_wrapped text, key_version integer,
  stamped_layout text, file_id text, file_object_key text, file_data_key_wrapped text, file_key_version integer
)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.account_id, r.mode, r.stamped_object_key, r.data_key_wrapped, r.key_version,
    r.stamped_layout, f.id, f.object_key, f.data_key_wrapped, f.key_version
  from requests r
  left join files f on f.id = r.file_id and f.account_id = r.account_id and f.mode = r.mode
  where r.id = p_request_id and r.stamped_object_key = p_object_key and app_signer_link_generation(r) = p_generation
    and app_request_links_live(r)
    and (r.stamped_layout = 'whole' or (f.object_key is not null and f.data_key_wrapped is not null))
$$;

-- The files Worker's door for the dashboard's scan link (/r/{link}): how to
-- open the returned scan the request names now. No row once the request's
-- data is deleted.
create or replace function files_resolve_result_scan(p_request_id text, p_file_id text)
returns table (account_id text, mode text, object_key text, data_key_wrapped text, key_version integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select f.account_id, f.mode, f.object_key, f.data_key_wrapped, f.key_version
  from requests r join files f on f.id = r.result_scan_file_id and f.account_id = r.account_id and f.mode = r.mode
  where r.id = p_request_id and f.id = p_file_id and r.data_deleted_at is null and f.deleted_at is null
    and f.object_key is not null and f.data_key_wrapped is not null
$$;

grant execute on function signer_resolve(text, text), pdf_resolve(text), signer_frame_origins(text), files_resolve_download(text, text, text), files_resolve_result_scan(text, text) to pfp_public;
