-- Separate append-only owner-paired Instagram source credential. It is not an agent grant.
begin;
create table public.bookmark_instagram_source_grants (
 owner_id text primary key check(owner_id ~ '^[0-9]{1,25}$'),
 account text not null check(account ~ '^[a-z0-9_.]{1,30}$'),
 token_hash text not null unique check(token_hash ~ '^[a-f0-9]{64}$'),
 issued_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '90 days'),
 revoked_at timestamptz,
 last_received_at timestamptz,
 last_saved_revision bigint
);
alter table public.bookmark_instagram_source_grants enable row level security;
revoke all on public.bookmark_instagram_source_grants from public,anon,authenticated;
grant select,insert,update on public.bookmark_instagram_source_grants to service_role;

create function public.bookmark_instagram_pair(p_owner text,p_account text,p_hash text) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 if p_owner is null or p_owner !~ '^[0-9]{1,25}$' or p_account is null or p_account !~ '^[a-z0-9_.]{1,30}$'
    or p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return null; end if;
 perform 1 from public.bookmark_pilot_x_connection where id='owner' and user_id=p_owner for update;
 if not found then return null; end if;
 insert into public.bookmark_instagram_source_grants(owner_id,account,token_hash)
 values(p_owner,p_account,p_hash)
 on conflict(owner_id) do update set account=excluded.account,token_hash=excluded.token_hash,
 issued_at=now(),expires_at=now()+interval '90 days',revoked_at=null,last_received_at=null,last_saved_revision=null;
 return jsonb_build_object('paired',true,'account',p_account,'expiresInDays',90);
exception when unique_violation then return null;
end $$;
create function public.bookmark_instagram_resolve(p_hash text) returns jsonb
language sql stable security invoker set search_path=public,pg_temp as $$
 select jsonb_build_object('ownerId',g.owner_id,'account',g.account)
 from public.bookmark_instagram_source_grants g join public.bookmark_pilot_x_connection c on c.id='owner' and c.user_id=g.owner_id
 where g.token_hash=p_hash and g.revoked_at is null and g.expires_at>now()
$$;
create function public.bookmark_instagram_source_status(p_owner text) returns jsonb
language sql stable security invoker set search_path=public,pg_temp as $$
 select jsonb_build_object('paired',g.revoked_at is null and g.expires_at>now(),'account',g.account,
 'expiresAt',g.expires_at,'lastReceivedAt',g.last_received_at,'lastSavedRevision',g.last_saved_revision)
 from public.bookmark_instagram_source_grants g join public.bookmark_pilot_x_connection c on c.id='owner' and c.user_id=g.owner_id
 where g.owner_id=p_owner
$$;
create function public.bookmark_instagram_revoke(p_owner text) returns boolean
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 perform 1 from public.bookmark_pilot_x_connection where id='owner' and user_id=p_owner for update;
 if not found then return false; end if;
 update public.bookmark_instagram_source_grants set revoked_at=now() where owner_id=p_owner and revoked_at is null;
 return true;
end $$;
-- Only the trusted application server constructs the validated import snapshot.
-- A public caller with the source bearer cannot read a snapshot or submit a CAS body.
create function public.bookmark_instagram_source_cas(p_hash text,p_owner text,p_account text,p_expected bigint,p_snapshot jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare current_rev bigint;
begin
 perform 1 from public.bookmark_pilot_x_connection where id='owner' and user_id=p_owner for update;
 if not found then return null; end if;
 perform 1 from public.bookmark_instagram_source_grants where token_hash=p_hash and owner_id=p_owner and account=p_account
 and revoked_at is null and expires_at>now() for update;
 if not found then return null; end if;
 if p_snapshot is null then
  select revision into current_rev from public.bookmark_collection_state where owner_id=p_owner for update;
  if coalesce(current_rev,0)<>p_expected then return jsonb_build_object('conflict',true); end if;
 else
  if not public.bookmark_collection_compare_set(p_owner,p_expected,p_snapshot) then return jsonb_build_object('conflict',true);end if;
  current_rev=p_expected+1;
 end if;
 update public.bookmark_instagram_source_grants set last_received_at=now(),last_saved_revision=coalesce(current_rev,0) where owner_id=p_owner;
 return jsonb_build_object('accepted',true,'revision',coalesce(current_rev,0),'replayed',p_snapshot is null);
end $$;
-- Owner changes must revoke the source grant, including remove then re-add.
create function public.bookmark_instagram_revoke_on_owner() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if OLD.id='owner' and (TG_OP='DELETE' or OLD.user_id is distinct from NEW.user_id or OLD.id is distinct from NEW.id) then
  update public.bookmark_instagram_source_grants set revoked_at=now() where owner_id=OLD.user_id and revoked_at is null;
 end if;
 if TG_OP='DELETE' then return OLD; end if;
 return NEW;
end $$;
create trigger bookmark_instagram_revoke_on_owner after update or delete on public.bookmark_pilot_x_connection
 for each row execute function public.bookmark_instagram_revoke_on_owner();
revoke all on function public.bookmark_instagram_pair(text,text,text),public.bookmark_instagram_resolve(text),
 public.bookmark_instagram_source_status(text),public.bookmark_instagram_revoke(text),
 public.bookmark_instagram_source_cas(text,text,text,bigint,jsonb),public.bookmark_instagram_revoke_on_owner()
 from public,anon,authenticated;
grant execute on function public.bookmark_instagram_pair(text,text,text),public.bookmark_instagram_resolve(text),
 public.bookmark_instagram_source_status(text),public.bookmark_instagram_revoke(text),
 public.bookmark_instagram_source_cas(text,text,text,bigint,jsonb) to service_role;
commit;
