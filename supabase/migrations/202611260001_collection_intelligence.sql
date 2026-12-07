-- Collection intelligence is additive and private. Apply only after production migration approval.
begin;
create table if not exists public.bookmark_collection_state (
  owner_id text primary key check (owner_id ~ '^[0-9]{1,25}$'),
  revision bigint not null check (revision >= 1),
  snapshot jsonb not null,
  updated_at timestamptz not null default now(),
  constraint collection_snapshot_shape check ((
    snapshot->>'schemaVersion' = '1'
    and (snapshot->>'revision')::bigint = revision
    and jsonb_typeof(snapshot->'collections') = 'array'
    and jsonb_typeof(snapshot->'items') = 'array'
    and jsonb_typeof(snapshot->'memberships') = 'array'
    and jsonb_typeof(snapshot->'memories') = 'array'
    and jsonb_typeof(snapshot->'receipts') = 'array'
    and jsonb_typeof(snapshot->'rules') = 'array'
    and jsonb_typeof(snapshot->'artifacts') = 'array'
    and jsonb_typeof(snapshot->'views') = 'array'
    and jsonb_typeof(snapshot->'feedback') = 'array'
    and jsonb_typeof(snapshot->'appliedKeys') = 'array'
    and jsonb_typeof(snapshot->'coverage') = 'object'
    and pg_column_size(snapshot) <= 33554432
  ) is true)
);
create table if not exists public.bookmark_collection_tokens (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  owner_id text not null check (owner_id ~ '^[0-9]{1,25}$'),
  scope text not null default 'collection_sync' check (scope = 'collection_sync'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '90 days'),
  revoked_at timestamptz,
  last_used_at timestamptz
);
create index if not exists bookmark_collection_tokens_owner on public.bookmark_collection_tokens(owner_id);
alter table public.bookmark_collection_state enable row level security;
alter table public.bookmark_collection_tokens enable row level security;
revoke all on public.bookmark_collection_state, public.bookmark_collection_tokens from public, anon, authenticated;
grant select, insert, update, delete on public.bookmark_collection_state, public.bookmark_collection_tokens to service_role;

create or replace function public.bookmark_collection_compare_set(p_owner text,p_expected bigint,p_snapshot jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.bookmark_pilot_x_connection where id = 'owner' and user_id = p_owner)
    then raise exception 'owner-required' using errcode = '42501'; end if;
  if p_expected < 0 or p_snapshot->>'schemaVersion' is distinct from '1'
     or (p_snapshot->>'revision')::bigint is distinct from p_expected + 1
     then raise exception 'invalid-revision' using errcode = '22023'; end if;
  update public.bookmark_collection_state set revision=p_expected+1,snapshot=p_snapshot,updated_at=now()
    where owner_id=p_owner and revision=p_expected;
  if found then return true; end if;
  if p_expected=0 then
    insert into public.bookmark_collection_state(owner_id,revision,snapshot) values (p_owner,1,p_snapshot)
      on conflict(owner_id) do nothing;
    return found;
  end if;
  return false;
end $$;

create or replace function public.bookmark_collection_issue_token(p_owner text,p_hash text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from public.bookmark_pilot_x_connection where id = 'owner' and user_id = p_owner for update;
  if not found then raise exception 'owner-required' using errcode = '42501'; end if;
  if p_hash !~ '^[a-f0-9]{64}$' then raise exception 'invalid-hash'; end if;
  -- Rotation leaves the old token unusable in the same transaction.
  update public.bookmark_collection_tokens set revoked_at=now() where owner_id=p_owner and revoked_at is null;
  insert into public.bookmark_collection_tokens(token_hash,owner_id) values(p_hash,p_owner);
  return true;
end $$;

create or replace function public.bookmark_collection_verify_token(p_hash text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner text;
begin
  select t.owner_id into v_owner from public.bookmark_collection_tokens t
    join public.bookmark_pilot_x_connection c on c.id='owner' and c.user_id=t.owner_id
    where t.token_hash=p_hash and t.revoked_at is null and t.expires_at>now();
  if v_owner is not null then
    update public.bookmark_collection_tokens set last_used_at=now()
      where token_hash=p_hash and (last_used_at is null or last_used_at<now()-interval '5 minutes');
  end if;
  return v_owner;
end $$;
revoke all on function public.bookmark_collection_compare_set(text,bigint,jsonb) from public,anon,authenticated;
revoke all on function public.bookmark_collection_issue_token(text,text) from public,anon,authenticated;
revoke all on function public.bookmark_collection_verify_token(text) from public,anon,authenticated;
grant execute on function public.bookmark_collection_compare_set(text,bigint,jsonb) to service_role;
grant execute on function public.bookmark_collection_issue_token(text,text) to service_role;
grant execute on function public.bookmark_collection_verify_token(text) to service_role;
commit;
