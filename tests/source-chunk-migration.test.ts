import { readFileSync,existsSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect,it } from 'vitest';
it('executes the new chunk refresher without turning generated titles into source text',async()=>{
  const next='supabase/migrations/20261018154317_bookmark_evidence_provenance.sql';
  const sql=readFileSync(existsSync(next)?next:'supabase/migrations/20260927034254_bookmark_library_intelligence_v2_p0.sql','utf8');
  const fn=sql.match(/create or replace function public\.bookmark_pilot_refresh_chunks\(target_id text\)[\s\S]*?end \$\$;/i)?.[0];
  const db=new PGlite();
  try {
    await db.exec(`create schema extensions;
      create function extensions.digest(input text, algorithm text) returns bytea language sql immutable as $$ select decode(md5(input),'hex') $$;
      create function public.bookmark_pilot_parse_timestamp(input text) returns real language sql as $$ select null::real $$;
      create table bookmark_pilot_bookmarks(id text primary key,title text,text text,ai_title text,ai_summary text,ai_why_useful text,primary_category text,primary_tag text,ai_tags text[],ai_related_projects text[],video_summary text,video_transcript_excerpt text,video_key_moments jsonb);
      create table bookmark_pilot_chunks(bookmark_id text,chunk_kind text,chunk_index int,content text,content_hash text,start_seconds real,metadata jsonb);
      insert into bookmark_pilot_bookmarks(id,text,ai_title) values ('1','Original wording','Generated interpretation'),('2',null,'Generated only');
      insert into bookmark_pilot_bookmarks(id,title,video_summary) values ('3','Edited display title','Video analysis');`);
    await db.exec(fn!);await db.exec("select bookmark_pilot_refresh_chunks('1');select bookmark_pilot_refresh_chunks('2');select bookmark_pilot_refresh_chunks('3');");
    const sources=await db.query<{bookmark_id:string;content:string}>("select bookmark_id,content from bookmark_pilot_chunks where chunk_kind='post'");
    expect(sources.rows).toEqual([{bookmark_id:'1',content:'Original wording'}]);
    const analysis=await db.query<{content:string}>("select content from bookmark_pilot_chunks where bookmark_id='2' and chunk_kind='ai_summary'");
    expect(analysis.rows[0].content).toBe('Generated only');
    const display=await db.query<{content:string}>("select content from bookmark_pilot_chunks where bookmark_id='3' and chunk_kind='ai_summary'");
    expect(display.rows[0]?.content).toBe('Edited display title\nVideo analysis');
  } finally {await db.close();}
});
