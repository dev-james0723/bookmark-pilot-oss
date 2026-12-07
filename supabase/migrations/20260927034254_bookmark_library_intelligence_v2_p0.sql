create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- The checked-in baseline predates these already-live columns. Keep local replay
-- self-contained without rewriting or pretending to recreate live history.
alter table public.bookmark_pilot_bookmarks add column if not exists ai_title text;
alter table public.bookmark_pilot_bookmarks add column if not exists ai_summary text;
alter table public.bookmark_pilot_bookmarks add column if not exists ai_why_useful text;
alter table public.bookmark_pilot_bookmarks add column if not exists primary_category text;
alter table public.bookmark_pilot_bookmarks add column if not exists primary_tag text;
alter table public.bookmark_pilot_bookmarks add column if not exists ai_tags text[] not null default '{}';
alter table public.bookmark_pilot_bookmarks add column if not exists ai_related_projects text[] not null default '{}';
alter table public.bookmark_pilot_bookmarks add column if not exists content_type text;
alter table public.bookmark_pilot_bookmarks add column if not exists has_video boolean not null default false;
alter table public.bookmark_pilot_bookmarks add column if not exists video_transcript_excerpt text;
alter table public.bookmark_pilot_bookmarks add column if not exists video_key_moments jsonb not null default '[]'::jsonb;

create table if not exists public.bookmark_pilot_chunks (
  id uuid primary key default gen_random_uuid(),
  bookmark_id text not null references public.bookmark_pilot_bookmarks(id) on delete cascade,
  chunk_kind text not null check (chunk_kind in ('post','ai_summary','video_transcript','video_key_moment','note','decision')),
  chunk_index integer not null default 0 check (chunk_index >= 0),
  content text not null check (length(btrim(content)) > 0),
  start_seconds real,
  end_seconds real,
  metadata jsonb not null default '{}'::jsonb,
  content_hash text not null,
  embedding extensions.vector(384),
  embedding_model text,
  embedding_status text not null default 'pending' check (embedding_status in ('pending','processing','complete','failed')),
  embedding_attempts integer not null default 0,
  embedding_error text,
  embedded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bookmark_id, chunk_kind, chunk_index, content_hash)
);

alter table public.bookmark_pilot_chunks enable row level security;
revoke all on table public.bookmark_pilot_chunks from public, anon, authenticated;
grant select, insert, update, delete on table public.bookmark_pilot_chunks to service_role;

create index if not exists bookmark_pilot_chunks_bookmark_idx on public.bookmark_pilot_chunks(bookmark_id);
create index if not exists bookmark_pilot_chunks_status_idx on public.bookmark_pilot_chunks(embedding_status);
create index if not exists bookmark_pilot_chunks_fts_idx on public.bookmark_pilot_chunks
  using gin (to_tsvector('simple', content));
create index if not exists bookmark_pilot_chunks_embedding_hnsw_idx on public.bookmark_pilot_chunks
  using hnsw (embedding extensions.vector_ip_ops);

create or replace function public.bookmark_pilot_parse_timestamp(value text)
returns real language plpgsql immutable strict as $$
declare parts text[]; total real := 0; part text;
begin
  parts := string_to_array(value, ':');
  foreach part in array parts loop total := total * 60 + part::real; end loop;
  return greatest(0, total);
exception when others then return null;
end $$;

create or replace function public.bookmark_pilot_refresh_chunks(target_id text)
returns integer language plpgsql security invoker set search_path = public, extensions as $$
declare b public.bookmark_pilot_bookmarks%rowtype; moment jsonb; idx integer := 0; body text; inserted_count integer := 0;
begin
  select * into b from public.bookmark_pilot_bookmarks where id = target_id;
  if not found then return 0; end if;
  delete from public.bookmark_pilot_chunks where bookmark_id = target_id
    and chunk_kind in ('post','ai_summary','video_transcript','video_key_moment');

  body := btrim(concat_ws(E'\n', nullif(b.ai_title,''), nullif(b.title,''), nullif(b.text,'')));
  if body <> '' then
    insert into public.bookmark_pilot_chunks(bookmark_id,chunk_kind,chunk_index,content,content_hash,metadata)
    values (b.id,'post',0,body,encode(extensions.digest(body,'sha256'),'hex'),jsonb_build_object('coverage','source'));
    inserted_count := inserted_count + 1;
  end if;

  body := btrim(concat_ws(E'\n', nullif(b.ai_summary,''), nullif(b.ai_why_useful,''), nullif(b.primary_category,''), nullif(b.primary_tag,''),
    nullif(array_to_string(b.ai_tags,' '),''), nullif(array_to_string(b.ai_related_projects,' '),'')));
  if body <> '' then
    insert into public.bookmark_pilot_chunks(bookmark_id,chunk_kind,chunk_index,content,content_hash,metadata)
    values (b.id,'ai_summary',0,body,encode(extensions.digest(body,'sha256'),'hex'),jsonb_build_object('coverage','analysis'));
    inserted_count := inserted_count + 1;
  end if;

  body := btrim(coalesce(b.video_transcript_excerpt,''));
  if body <> '' then
    insert into public.bookmark_pilot_chunks(bookmark_id,chunk_kind,chunk_index,content,content_hash,metadata)
    values (b.id,'video_transcript',0,body,encode(extensions.digest(body,'sha256'),'hex'),jsonb_build_object('coverage','partial'));
    inserted_count := inserted_count + 1;
  end if;

  for moment in select value from jsonb_array_elements(coalesce(to_jsonb(b.video_key_moments),'[]'::jsonb)) loop
    body := btrim(concat_ws(E'\n', nullif(moment->>'title',''), nullif(moment->>'detail','')));
    if body <> '' then
      insert into public.bookmark_pilot_chunks(bookmark_id,chunk_kind,chunk_index,content,start_seconds,content_hash,metadata)
      values (b.id,'video_key_moment',idx,body,public.bookmark_pilot_parse_timestamp(moment->>'timestamp'),
        encode(extensions.digest(body || coalesce(moment->>'timestamp',''),'sha256'),'hex'),
        jsonb_build_object('coverage','key_moment','timestamp',moment->>'timestamp'));
      inserted_count := inserted_count + 1; idx := idx + 1;
    end if;
  end loop;
  return inserted_count;
end $$;

create or replace function public.bookmark_pilot_chunks_trigger()
returns trigger language plpgsql security invoker set search_path = public, extensions as $$
begin perform public.bookmark_pilot_refresh_chunks(new.id); return new; end $$;

drop trigger if exists bookmark_pilot_refresh_chunks_trigger on public.bookmark_pilot_bookmarks;
create trigger bookmark_pilot_refresh_chunks_trigger after insert or update of title,text,ai_title,ai_summary,ai_why_useful,
  primary_category,primary_tag,ai_tags,ai_related_projects,video_transcript_excerpt,video_key_moments
  on public.bookmark_pilot_bookmarks for each row execute function public.bookmark_pilot_chunks_trigger();

create or replace function public.bookmark_pilot_hybrid_search(
  query_text text, query_embedding extensions.vector(384) default null, match_count integer default 8,
  filter_project text default null, filter_content_type text default null, filter_bookmark_ids text[] default null,
  video_only boolean default false
) returns table (
  bookmark_id text, chunk_id uuid, score real, semantic_score real, lexical_score real, title text,
  source_url text, excerpt text, chunk_kind text, start_seconds real, end_seconds real,
  project text, category text, tags text[], reason text
) language sql stable security invoker set search_path = public, extensions as $$
with candidates as (
  select c.*, b.source_url, coalesce(nullif(b.ai_title,''),nullif(b.title,''),nullif(b.primary_tag,''),'Saved item') as display_title,
    b.ai_related_projects, b.primary_category, b.ai_tags, b.content_type, b.has_video,
    case when query_embedding is null or c.embedding is null then 0 else greatest(0, -(c.embedding <#> query_embedding)) end::real as sem,
    case when btrim(query_text) = '' then 0 else ts_rank_cd(to_tsvector('simple',c.content), plainto_tsquery('simple',query_text)) end::real as lex
  from public.bookmark_pilot_chunks c join public.bookmark_pilot_bookmarks b on b.id = c.bookmark_id
  where (filter_project is null or filter_project = any(coalesce(b.ai_related_projects,'{}'::text[])))
    and (filter_content_type is null or b.content_type = filter_content_type)
    and (filter_bookmark_ids is null or b.id = any(filter_bookmark_ids))
    and (not video_only or b.has_video or c.chunk_kind like 'video_%')
), ranked as (
  select *, (sem * .72 + least(1,lex) * .23 + case when lower(query_text)=any(select lower(x) from unnest(coalesce(ai_tags,'{}'::text[])) x) then .05 else 0 end)::real as combined
  from candidates where sem > 0 or lex > 0
)
select bookmark_id,id,combined,sem,lex,display_title,source_url,left(content,700),chunk_kind,start_seconds,end_seconds,
  case when array_length(ai_related_projects,1)>0 then ai_related_projects[1] end,primary_category,coalesce(ai_tags,'{}'::text[]),
  case when sem >= lex then 'Meaning match' else 'Keyword match' end
from ranked order by combined desc, sem desc, lex desc limit least(greatest(match_count,1),50)
$$;

revoke all on function public.bookmark_pilot_refresh_chunks(text) from public, anon, authenticated;
revoke all on function public.bookmark_pilot_parse_timestamp(text) from public, anon, authenticated;
revoke all on function public.bookmark_pilot_chunks_trigger() from public, anon, authenticated;
revoke all on function public.bookmark_pilot_hybrid_search(text,extensions.vector,integer,text,text,text[],boolean) from public, anon, authenticated;
grant execute on function public.bookmark_pilot_refresh_chunks(text) to service_role;
grant execute on function public.bookmark_pilot_parse_timestamp(text) to service_role;
grant execute on function public.bookmark_pilot_hybrid_search(text,extensions.vector,integer,text,text,text[],boolean) to service_role;

do $$ declare row record; begin for row in select id from public.bookmark_pilot_bookmarks loop perform public.bookmark_pilot_refresh_chunks(row.id); end loop; end $$;
