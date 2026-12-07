-- LOCAL CANDIDATE ONLY. Separate production approval required.
-- Preserve original bookmark rows. Existing chunks are refreshed only when the owner explicitly runs the refresher or a normal source update triggers it.
-- Generated titles belong to analysis; original post quotations contain captured text only.

create or replace function public.bookmark_pilot_refresh_chunks(target_id text)
returns integer language plpgsql security invoker set search_path = public, extensions as $$
declare b public.bookmark_pilot_bookmarks%rowtype; moment jsonb; idx integer := 0; body text; inserted_count integer := 0;
begin
  select * into b from public.bookmark_pilot_bookmarks where id = target_id;
  if not found then return 0; end if;
  delete from public.bookmark_pilot_chunks where bookmark_id = target_id
    and chunk_kind in ('post','ai_summary','video_transcript','video_key_moment');

  body := btrim(coalesce(b.text,''));
  if body <> '' then
    insert into public.bookmark_pilot_chunks(bookmark_id,chunk_kind,chunk_index,content,content_hash,metadata)
    values (b.id,'post',0,body,encode(extensions.digest(body,'sha256'),'hex'),jsonb_build_object('coverage','source'));
    inserted_count := inserted_count + 1;
  end if;

  body := btrim(concat_ws(E'\n', nullif(b.title,''), nullif(b.ai_title,''), nullif(b.ai_summary,''), nullif(b.ai_why_useful,''), nullif(to_jsonb(b)->>'video_summary',''), nullif(b.primary_category,''), nullif(b.primary_tag,''),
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

revoke all on function public.bookmark_pilot_refresh_chunks(text) from public, anon, authenticated;
grant execute on function public.bookmark_pilot_refresh_chunks(text) to service_role;
