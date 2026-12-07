import {describe,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';

describe('durable X observed vs official-verified event queue',()=>{
  it('keeps unverified clicks private and idempotent; releases only after a fresh official save',async()=>{
    const db=new PGlite();
    try {
      await db.waitReady;
      await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;');
      await db.exec(`CREATE TABLE public.bookmark_pilot_x_account_saves(
        user_id text NOT NULL,bookmark_id text NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(user_id,bookmark_id));`);
      const sql=await readFile('supabase/migrations/20261123043500_x_bookmark_instant_events.sql','utf8');
      await db.exec(sql);
      const invalid=await db.query('SELECT public.bookmark_pilot_capture_x_event($1,$2) as ok',['bad','mac_browser']);
      expect(invalid.rows[0]).toMatchObject({ok:false});
      const ok=await db.query('SELECT public.bookmark_pilot_capture_x_event($1,$2) as ok',['1234567890','mac_browser']);
      expect(ok.rows[0]).toMatchObject({ok:true});
      await db.query('SELECT public.bookmark_pilot_capture_x_event($1,$2)',['1234567890','mac_browser']);
      const count=await db.query('SELECT count(*)::integer as n,max(observations) as attempts FROM public.bookmark_pilot_instant_events');
      expect(count.rows[0]).toMatchObject({n:1,attempts:2});
      let results=await db.query('SELECT * FROM public.bookmark_pilot_list_verified_x_events(NULL,NULL,NULL,30)');
      expect(results.rows).toHaveLength(0);
      await db.query("INSERT INTO public.bookmark_pilot_x_account_saves(user_id,bookmark_id,last_seen_at) VALUES('222','1234567890',now()-interval '1 day')");
      results=await db.query('SELECT * FROM public.bookmark_pilot_list_verified_x_events(NULL,NULL,NULL,30)');
      expect(results.rows).toHaveLength(0);
      await db.query("UPDATE public.bookmark_pilot_x_account_saves SET last_seen_at=now()+interval '1 second'");
      results=await db.query('SELECT * FROM public.bookmark_pilot_list_verified_x_events(NULL,NULL,NULL,30)');
      expect(results.rows).toHaveLength(1);
      expect(results.rows[0]).toMatchObject({post_id:'1234567890',account_id:'222',source:'mac_browser'});
      const noAnon=await db.query("SELECT has_function_privilege('anon','public.bookmark_pilot_capture_x_event(text,text)','EXECUTE') AS allowed");
      expect(noAnon.rows[0]).toMatchObject({allowed:false});
      const row=results.rows[0] as {verified_at:string;post_id:string;account_id:string};
      const later=await db.query('SELECT * FROM public.bookmark_pilot_list_verified_x_events($1,$2,$3,30)',[row.verified_at,row.post_id,row.account_id]);
      expect(later.rows).toHaveLength(0);
    }finally{await db.close();}
  },30000);
});
