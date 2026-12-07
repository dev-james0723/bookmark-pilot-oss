-- Candidate-only migration: authenticated native verifier -> atomic binding.
begin;
create unique index bookmark_collection_unique_bound_agent
  on public.bookmark_collection_verified_bindings(owner_id,workspace_id,agent_id);
create unique index bookmark_collection_unique_binding_proof
  on public.bookmark_collection_verified_bindings(proof_id);

create function public.bookmark_collection_record_verified_binding(
 p_owner text,p_collection text,p_workspace text,p_agent text,p_expected bigint,
 p_verified_at text,p_proof text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare s public.bookmark_collection_state%rowtype; c jsonb; idx integer;
 binding jsonb; receipt jsonb; updated jsonb;
begin
 if p_owner is null or p_owner !~ '^[0-9]{1,25}$'
 or p_collection is null or p_collection !~ '^[A-Za-z0-9_.-]{1,160}$'
 or p_workspace is null or p_workspace !~ '^[A-Za-z0-9_.-]{1,160}$'
 or p_agent is null or p_agent !~ '^[A-Za-z0-9_.-]{1,160}$'
 or p_proof is null or p_proof !~ '^[a-f0-9]{64}$'
 or p_expected is null or p_expected < 1 or p_verified_at is null
 or p_verified_at !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
 then return null; end if;
 if p_verified_at::timestamptz < now()-interval '5 minutes'
 or p_verified_at::timestamptz > now()+interval '30 seconds' then return null; end if;
 perform 1 from public.bookmark_pilot_x_connection where id='owner' and user_id=p_owner for update;
 if not found then return null; end if;
 select * into s from public.bookmark_collection_state where owner_id=p_owner for update;
 if not found or s.revision<>p_expected then return null; end if;
 select e.value,(e.ordinality-1)::integer into c,idx
 from jsonb_array_elements(s.snapshot->'collections') with ordinality e(value,ordinality)
 where e.value->>'id'=p_collection;
 if not found or c->'connected' is distinct from 'true'::jsonb
 or c->'nativeAgentBinding'->>'status' not in ('pending','unknown','blocked')
 or c->'nativeAgentBinding'->>'status' is null then return null; end if;
 if exists(select 1 from public.bookmark_collection_verified_bindings
 where proof_id=p_proof or (owner_id=p_owner and (collection_id=p_collection
 or (workspace_id=p_workspace and agent_id=p_agent)))) then return null; end if;
 binding=jsonb_build_object('status','verified','workspaceId',p_workspace,'agentId',p_agent,'verifiedAt',p_verified_at);
 receipt=jsonb_build_object('id','binding-'||p_proof,'collectionId',p_collection,
 'stage','native_binding','status','ok','sourceRevision',p_expected+1,
 'evidence',jsonb_build_object('method','native_mcp_list_agents','trustedVerifier',true,'proofId',p_proof),
 'createdAt',p_verified_at);
 updated=jsonb_set(s.snapshot,ARRAY['collections',idx::text,'nativeAgentBinding'],binding,false);
 updated=jsonb_set(updated,ARRAY['collections',idx::text,'updatedAt'],to_jsonb(p_verified_at),true);
 updated=jsonb_set(updated,'{revision}',to_jsonb(p_expected+1));
 updated=jsonb_set(updated,'{receipts}',(updated->'receipts')||jsonb_build_array(receipt));
 if jsonb_array_length(updated->'receipts')>50000 or pg_column_size(updated)>33554432 then return null; end if;
 insert into public.bookmark_collection_verified_bindings(owner_id,collection_id,workspace_id,agent_id,verified_at,proof_id)
 values(p_owner,p_collection,p_workspace,p_agent,p_verified_at,p_proof);
 update public.bookmark_collection_state set revision=p_expected+1,snapshot=updated,updated_at=now()
 where owner_id=p_owner and revision=p_expected;
 if not found then raise exception 'binding-revision-conflict'; end if;
 return jsonb_build_object('verified',true,'collectionId',p_collection,'workspaceId',p_workspace,'agentId',p_agent,'revision',p_expected+1);
exception when unique_violation or invalid_datetime_format or datetime_field_overflow then
 return null;
end $$;
revoke all on function public.bookmark_collection_record_verified_binding(text,text,text,text,bigint,text,text) from public,anon,authenticated;
grant execute on function public.bookmark_collection_record_verified_binding(text,text,text,text,bigint,text,text) to service_role;
commit;
