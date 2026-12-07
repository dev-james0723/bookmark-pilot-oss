-- Candidate migration; no production application or live grant issuance.
begin;
create table public.bookmark_collection_verified_bindings (
 owner_id text not null check (owner_id ~ '^[0-9]{1,25}$'),
 collection_id text not null check (collection_id ~ '^[A-Za-z0-9_.-]{1,160}$'),
 workspace_id text not null check (length(workspace_id) between 1 and 200),
 agent_id text not null check (length(agent_id) between 1 and 200),
 verified_at text not null check (length(verified_at) between 1 and 100),
 proof_id text not null check (length(proof_id) between 1 and 200),
 primary key(owner_id,collection_id)
);
-- Only a trusted native verifier may populate this table. Neither an owner
-- snapshot nor a worker receipt is a substitute for that independent proof.
create table public.bookmark_collection_read_grants (
 token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
 owner_id text not null, collection_id text not null,
 workspace_id text not null, agent_id text not null, proof_id text not null,
 policy jsonb not null, expires_at timestamptz not null default(now()+interval '24 hours'),
 revoked_at timestamptz
);
create index bookmark_collection_read_grants_scope on public.bookmark_collection_read_grants(owner_id,collection_id);
alter table public.bookmark_collection_verified_bindings enable row level security;
alter table public.bookmark_collection_read_grants enable row level security;
revoke all on public.bookmark_collection_verified_bindings,public.bookmark_collection_read_grants from public,anon,authenticated;
grant select,insert,update,delete on public.bookmark_collection_verified_bindings,public.bookmark_collection_read_grants to service_role;
create function public.bookmark_collection_read_policy(c jsonb) returns jsonb
language sql immutable set search_path=public,pg_temp as $$
 select jsonb_build_object('connected',c->'connected','binding',c->'nativeAgentBinding',
 'privacyScope',c->'privacyScope','authorizedWorkspaces',c->'authorizedWorkspaces')
$$;
create function public.bookmark_collection_issue_read(p_owner text,p_collection text,p_hash text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare c jsonb; b public.bookmark_collection_verified_bindings%rowtype;
begin
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return null; end if;
 perform 1 from public.bookmark_pilot_x_connection where id='owner' and user_id=p_owner for update;
 if not found then return null; end if;
 perform 1 from public.bookmark_collection_state where owner_id=p_owner for update;
 if not found then return null; end if;
 select x into c from public.bookmark_collection_state s
 cross join lateral jsonb_array_elements(s.snapshot->'collections') x
 where s.owner_id=p_owner and x->>'id'=p_collection;
 if not found or c->'connected' is distinct from 'true'::jsonb or c->'nativeAgentBinding'->>'status' is distinct from 'verified' then return null; end if;
 select * into b from public.bookmark_collection_verified_bindings
 where owner_id=p_owner and collection_id=p_collection for share;
 if not found or c->'nativeAgentBinding'->>'workspaceId' is distinct from b.workspace_id
 or c->'nativeAgentBinding'->>'agentId' is distinct from b.agent_id
 or c->'nativeAgentBinding'->>'verifiedAt' is distinct from b.verified_at then return null; end if;
 update public.bookmark_collection_read_grants set revoked_at=now()
 where owner_id=p_owner and collection_id=p_collection and revoked_at is null;
 insert into public.bookmark_collection_read_grants(token_hash,owner_id,collection_id,workspace_id,agent_id,proof_id,policy)
 values(p_hash,p_owner,p_collection,b.workspace_id,b.agent_id,b.proof_id,public.bookmark_collection_read_policy(c));
 return jsonb_build_object('issued',true,'collectionId',p_collection,'workspaceId',b.workspace_id,'agentId',b.agent_id,'expiresInHours',24);
end $$;
-- A single transaction snapshot checks the grant, current owner, independent
-- binding and current collection policy before projecting any content.
create function public.bookmark_collection_read_scoped(p_hash text,p_collection text) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 with allowed as (
 select s.snapshot,s.revision,g.collection_id,g.agent_id,g.workspace_id,c
 from public.bookmark_collection_read_grants g
 join public.bookmark_pilot_x_connection o on o.id='owner' and o.user_id=g.owner_id
 join public.bookmark_collection_state s on s.owner_id=g.owner_id
 join public.bookmark_collection_verified_bindings b on b.owner_id=g.owner_id
 and b.collection_id=g.collection_id and b.workspace_id=g.workspace_id and b.agent_id=g.agent_id and b.proof_id=g.proof_id
 cross join lateral jsonb_array_elements(s.snapshot->'collections') c
 where g.token_hash=p_hash and g.collection_id=p_collection
 and g.revoked_at is null and g.expires_at>now() and c->>'id'=g.collection_id
 and c->'connected'='true'::jsonb and c->'nativeAgentBinding'->>'status'='verified'
 and c->'nativeAgentBinding'->>'workspaceId'=b.workspace_id
 and c->'nativeAgentBinding'->>'agentId'=b.agent_id
 and c->'nativeAgentBinding'->>'verifiedAt'=b.verified_at
 and g.policy=public.bookmark_collection_read_policy(c)
 ), visible as (
 select i, a.collection_id from allowed a
 cross join lateral jsonb_array_elements(a.snapshot->'items') i
 where exists(select 1 from jsonb_array_elements(a.snapshot->'memberships') m
 where m->>'collectionId'=a.collection_id and m->>'itemId'=i->>'id' and m->'active'='true'::jsonb)
 and ((i->>'platform' not in ('note','screenshot') and not (i ? 'originCollectionId'))
 or i->>'originCollectionId'=a.collection_id)
 )
 select jsonb_build_object('scope','collection_read','revision',a.revision,
 'collectionId',a.collection_id,'agentId',a.agent_id,'workspaceId',a.workspace_id,
 'collection',jsonb_build_object('id',a.collection_id,'name',a.c->'name','purpose',a.c->'purpose','outcome',a.c->'outcome','platform',a.c->'platform'),
 'items',coalesce((select jsonb_agg(jsonb_build_object(
 'id',i->'id','platform',i->'platform','sourceId',i->'sourceId','sourceUrl',i->'sourceUrl',
 'title',i->'title','text',i->'text','author',i->'author','tags',i->'tags',
 'capturedAt',i->'capturedAt','sourceSavedAt',i->'sourceSavedAt',
 'coverage',jsonb_build_object(
 'text',coalesce(length(i->>'text')>0,false) or exists(select 1 from jsonb_array_elements(i->'evidence') e
    where coalesce(length(e->>'text')>0,false) and (e->>'collectionId'=a.collection_id
    or (not(e ? 'collectionId') and e->>'kind' in ('caption','alt_text','ocr','transcript','visual','original_prompt')))),
 'images',false,'video',false,
 'transcript',exists(select 1 from jsonb_array_elements(i->'evidence') e where e->>'kind'='transcript'
    and coalesce(length(e->>'text')>0,false) and (e->>'collectionId'=a.collection_id or not(e ? 'collectionId')))),
 'evidence',coalesce((select jsonb_agg(jsonb_build_object('id',e->'id','kind',e->'kind','text',e->'text','sourceUrl',e->'sourceUrl','slide',e->'slide','startSeconds',e->'startSeconds','endSeconds',e->'endSeconds'))
 from jsonb_array_elements(i->'evidence') e where e->>'collectionId'=a.collection_id
 or (not (e ? 'collectionId') and e->>'kind' in ('caption','alt_text','ocr','transcript','visual','original_prompt'))),'[]'::jsonb)
 )) from visible),'[]'::jsonb),
 -- Derived data is excluded until its cross-source lineage is independently
 -- verified; no global snapshot, receipts, caches, or other collection rules.
 'derivedContentAvailable',false)
 from allowed a
$$;
create function public.bookmark_collection_revoke_reads(p_owner text,p_collection text default null) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare n integer;
begin
 update public.bookmark_collection_read_grants set revoked_at=now()
 where owner_id=p_owner and (p_collection is null or collection_id=p_collection) and revoked_at is null;
 get diagnostics n=row_count;
 if p_collection is null then
 update public.bookmark_collection_tokens set revoked_at=now() where owner_id=p_owner and revoked_at is null;
 end if;
 return n;
end $$;
create function public.bookmark_collection_revoke_on_state() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='DELETE' then
 perform public.bookmark_collection_revoke_reads(old.owner_id,null);
 return old;
 end if;
 update public.bookmark_collection_read_grants g set revoked_at=now()
 where g.owner_id=old.owner_id and g.revoked_at is null and
 (new.owner_id is distinct from old.owner_id or not exists(
 select 1 from jsonb_array_elements(new.snapshot->'collections') c
 where c->>'id'=g.collection_id and public.bookmark_collection_read_policy(c)=g.policy));
 return new;
end $$;
create trigger bookmark_collection_revoke_on_state after update or delete on public.bookmark_collection_state
for each row execute function public.bookmark_collection_revoke_on_state();
create function public.bookmark_collection_revoke_on_binding() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform public.bookmark_collection_revoke_reads(old.owner_id,old.collection_id);
 if tg_op='DELETE' then return old; end if; return new;
end $$;
create trigger bookmark_collection_revoke_on_binding after update or delete on public.bookmark_collection_verified_bindings
for each row execute function public.bookmark_collection_revoke_on_binding();
create function public.bookmark_collection_revoke_on_owner() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if old.id='owner' then
 if tg_op='DELETE' then perform public.bookmark_collection_revoke_reads(old.user_id,null);
 elsif new.user_id is distinct from old.user_id or new.id is distinct from old.id then
 perform public.bookmark_collection_revoke_reads(old.user_id,null);
 end if;
 end if;
 if tg_op='DELETE' then return old; end if; return new;
end $$;
create trigger bookmark_collection_revoke_on_owner after update or delete on public.bookmark_pilot_x_connection
for each row execute function public.bookmark_collection_revoke_on_owner();
revoke all on function public.bookmark_collection_read_policy(jsonb),
public.bookmark_collection_issue_read(text,text,text),public.bookmark_collection_read_scoped(text,text),
public.bookmark_collection_revoke_reads(text,text),public.bookmark_collection_revoke_on_state(),
public.bookmark_collection_revoke_on_binding(),public.bookmark_collection_revoke_on_owner() from public,anon,authenticated;
grant execute on function public.bookmark_collection_issue_read(text,text,text),
public.bookmark_collection_read_scoped(text,text),public.bookmark_collection_revoke_reads(text,text) to service_role;
commit;
