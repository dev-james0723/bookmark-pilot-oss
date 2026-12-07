-- A separately issued worker grant permits only source-bound draft proposals.
-- A collection_read grant stays read-only. No worker may confirm a preference,
-- verify a binding/readback, alter scope, ingest data or overwrite owner records.
begin;
alter table public.bookmark_collection_read_grants
 add column capability text not null default 'read' check(capability in ('read','propose'));
create table public.bookmark_collection_proposal_requests(
 owner_id text not null,collection_id text not null,request_key text not null,
 payload_hash text not null check(payload_hash ~ '^[a-f0-9]{64}$'),result_revision bigint not null,
 primary key(owner_id,collection_id,request_key)
);
alter table public.bookmark_collection_proposal_requests enable row level security;
revoke all on public.bookmark_collection_proposal_requests from public,anon,authenticated;
grant select,insert,delete on public.bookmark_collection_proposal_requests to service_role;
create function public.bookmark_collection_issue_worker(p_owner text,p_collection text,p_hash text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare issued jsonb;
begin
 issued=public.bookmark_collection_issue_read(p_owner,p_collection,p_hash);
 if issued is null then return null; end if;
 update public.bookmark_collection_read_grants set capability='propose' where token_hash=p_hash;
 return issued||jsonb_build_object('scope','collection_worker');
end $$;

create function public.bookmark_collection_worker_context(p_hash text,p_collection text) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 with permitted as (
   select g.owner_id,public.bookmark_collection_read_scoped(p_hash,p_collection) as view
   from public.bookmark_collection_read_grants g
   where g.token_hash=p_hash and g.collection_id=p_collection and g.capability='propose'
 ), current_state as (
   select p.view,s.snapshot from permitted p join public.bookmark_collection_state s on s.owner_id=p.owner_id
   where p.view is not null and (p.view->>'revision')::bigint=s.revision
 ), documents as (
   select a.view, a.snapshot,
   coalesce((select jsonb_agg(jsonb_build_object('id',r->'id','collectionId',r->'collectionId',
     'instruction',r->'instruction','examples',r->'examples','version',r->'version','active',true,'createdAt',r->'createdAt'))
     from jsonb_array_elements(a.snapshot->'rules') r where r->>'collectionId'=p_collection
     and r->'active'='true'::jsonb),'[]'::jsonb) rules,
   coalesce((select jsonb_agg(jsonb_build_object('id',m->'id','collectionId',m->'collectionId',
     'text',case when m->>'status'='retracted' then '' else m->>'text' end,
     'sourceIds',m->'sourceIds','status',m->'status','revision',m->'revision',
     'updatedAt',m->'updatedAt','stale',coalesce(m->'stale','false'::jsonb)))
     from jsonb_array_elements(a.snapshot->'memories') m
     where m->>'collectionId'=p_collection
     and (m->>'status'='retracted' or coalesce(m->'stale','false'::jsonb)='false'::jsonb)
     and m->>'status' in ('observed','uncertain','confirmed','retracted')
     and jsonb_typeof(m->'sourceIds')='array'
     and jsonb_array_length(m->'sourceIds')>0
     and not exists(select 1 from jsonb_array_elements_text(m->'sourceIds') sid
       where not exists(select 1 from jsonb_array_elements(a.view->'items') i where i->>'id'=sid))
   ),'[]'::jsonb) memories
   from current_state a
 )
 select view||jsonb_build_object('scope','collection_worker','rules',rules,'memories',memories,'derivedContentAvailable',true)
 from documents
$$;

create function public.bookmark_collection_propose(
 p_hash text,p_collection text,p_expected bigint,p_key text,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare g public.bookmark_collection_read_grants%rowtype;
 s public.bookmark_collection_state%rowtype; prior public.bookmark_collection_proposal_requests%rowtype;
 visible jsonb; entry jsonb; src jsonb; sid text; kind text; body text; provenance text;
 at text; nid text; artifacts jsonb; memories jsonb; counter integer:=0; updated jsonb;
begin
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or p_collection is null
 or p_collection !~ '^[A-Za-z0-9_.-]{1,160}$'
 or p_expected is null or p_expected<1 or p_key is null or p_key !~ '^[A-Za-z0-9_.-]{1,160}$'
 or jsonb_typeof(p_payload) is distinct from 'array'
 or jsonb_array_length(p_payload) not between 1 and 16
 or pg_column_size(p_payload)>262144 then return null; end if;
 select * into g from public.bookmark_collection_read_grants where token_hash=p_hash;
 if not found or g.collection_id<>p_collection or g.capability<>'propose' then return null; end if;
 -- Match the owner/state/grant lock order used by issuance and policy changes.
 perform 1 from public.bookmark_pilot_x_connection where id='owner' and user_id=g.owner_id for update;
 if not found then return null; end if;
 select * into s from public.bookmark_collection_state where owner_id=g.owner_id for update;
 if not found then return null; end if;
 select * into g from public.bookmark_collection_read_grants where token_hash=p_hash for update;
 if not found or g.collection_id<>p_collection or g.capability<>'propose'
 or g.revoked_at is not null or g.expires_at<=now() then return null; end if;
 visible=public.bookmark_collection_read_scoped(p_hash,p_collection);
 if visible is null then return null; end if;
 select * into prior from public.bookmark_collection_proposal_requests
 where owner_id=g.owner_id and collection_id=p_collection and request_key=p_key;
 if found then
   if prior.payload_hash<>encode(sha256(convert_to(p_payload::text,'UTF8')),'hex') then return null; end if;
   return jsonb_build_object('accepted',true,'replayed',true,'collectionId',p_collection,'revision',prior.result_revision);
 end if;
 if s.revision<>p_expected then return null; end if;
 artifacts=s.snapshot->'artifacts';memories=s.snapshot->'memories';
 at=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"');
 for entry in select value from jsonb_array_elements(p_payload) loop
   counter=counter+1;
   if jsonb_typeof(entry) is distinct from 'object' then return null; end if;
   kind=entry->>'kind';body=entry->>'body';provenance=entry->>'provenance';
   if kind is null or kind not in ('observation','prompt','reference','summary')
   or body is null or char_length(body) not between 1 and 16000
   or jsonb_typeof(entry->'sourceId') is distinct from 'string'
   or jsonb_typeof(entry->'body') is distinct from 'string'
   or jsonb_typeof(entry->'title') is distinct from 'string'
   or char_length(entry->>'title') not between 1 and 1000
   or provenance is null or provenance not in ('extracted','generated')
   or (select count(*) from jsonb_object_keys(entry))<>5 then return null; end if;
   sid=entry->>'sourceId';
   if sid is null or sid !~ '^[A-Za-z0-9_.:-]{1,180}$' then return null; end if;
   select i into src from jsonb_array_elements(visible->'items') i where i->>'id'=sid;
   if not found then return null; end if;
   -- Extracted material is an exact captured source excerpt, not an inference.
   if provenance='extracted' and not exists(
     select 1 from jsonb_array_elements(src->'evidence') e
     where e->>'kind' in ('caption','ocr','transcript','original_prompt')
     and position(body in coalesce(e->>'text',''))>0
   ) then return null; end if;
   if kind='observation' and provenance<>'generated' then return null; end if;
   nid='proposal-'||encode(sha256(convert_to(g.owner_id||':'||p_collection||':'||p_key,'UTF8')),'hex')||'-'||counter::text;
   if kind='observation' then
      memories=memories||jsonb_build_array(jsonb_build_object('id',nid,'collectionId',p_collection,
      'text',body,'sourceIds',jsonb_build_array(sid),'status','uncertain','revision',p_expected+1,
      'updatedAt',at,'stale',false));
   else
      artifacts=artifacts||jsonb_build_array(jsonb_build_object('id',nid,'collectionId',p_collection,
      'kind',kind,'title',entry->>'title','body',body,'sourceIds',jsonb_build_array(sid),
      'revision',p_expected+1,'createdAt',at,'provenance',provenance,'status','draft','stale',false));
   end if;
 end loop;
 updated=jsonb_set(s.snapshot,'{artifacts}',artifacts);
 updated=jsonb_set(updated,'{memories}',memories);
 updated=jsonb_set(updated,'{revision}',to_jsonb(p_expected+1));
 if pg_column_size(updated)>33554432 then return null; end if;
 insert into public.bookmark_collection_proposal_requests values(g.owner_id,p_collection,p_key,encode(sha256(convert_to(p_payload::text,'UTF8')),'hex'),p_expected+1);
 update public.bookmark_collection_state set revision=p_expected+1,snapshot=updated,updated_at=now()
 where owner_id=g.owner_id and revision=p_expected;
 if not found then raise exception 'proposal-revision-conflict'; end if;
 return jsonb_build_object('accepted',true,'replayed',false,'collectionId',p_collection,'revision',p_expected+1);
end $$;
revoke all on function public.bookmark_collection_issue_worker(text,text,text),
 public.bookmark_collection_propose(text,text,bigint,text,jsonb),public.bookmark_collection_worker_context(text,text) from public,anon,authenticated;
grant execute on function public.bookmark_collection_issue_worker(text,text,text),
 public.bookmark_collection_propose(text,text,bigint,text,jsonb),public.bookmark_collection_worker_context(text,text) to service_role;
commit;
