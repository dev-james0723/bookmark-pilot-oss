import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';

it('records only an owner-issued Share, detects collisions and reads only with an active owner worker grant', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE bookmark_pilot_bookmarks(id text PRIMARY KEY,title text,text text,ai_summary text,raw_links jsonb,source_url text,primary_category text,ai_title text,ai_tags text[],first_seen_at timestamptz,last_seen_at timestamptz);
      CREATE TABLE bookmark_pilot_x_connection(id text PRIMARY KEY,user_id text);
      INSERT INTO bookmark_pilot_x_connection VALUES ('owner','123');
      CREATE TABLE bookmark_pilot_social_bridge_tokens(token_hash text PRIMARY KEY, owner_user_id text NOT NULL,
        scope text NOT NULL CHECK(scope IN ('read','read_wake')),expires_at timestamptz NOT NULL, revoked_at timestamptz);
      INSERT INTO bookmark_pilot_social_bridge_tokens VALUES ('worker','123','read_wake',now()+interval '1 day',null);
    `);
    await db.exec(await readFile('supabase/migrations/202611250001_owner_share.sql','utf8'));
    const rpc = async (sql:string,args:unknown[]) =>
      (await db.query<{result:unknown}>('SELECT '+sql+' AS result',args)).rows[0].result;
    const hash='a'.repeat(64);
    expect(await rpc('bookmark_pilot_issue_social_token($1,$2,$3)',['999',hash,'share_execute'])).toBe(false);
    expect(await rpc('bookmark_pilot_issue_social_token($1,$2,$3)',['123',hash,'share_execute'])).toBe(true);
    const id='e51e89bf-1a6c-4586-aae2-f8a2837a51fe';
    const send=(token:string,post:string)=>rpc('bookmark_pilot_capture_share($1,$2,$3)',[token,id,post]);
    expect(await send('worker','42')).toBe('denied');
    expect(await send(hash,'42')).toBe('accepted');
    expect(await send(hash,'42')).toBe('replayed');
    expect(await send(hash,'43')).toBe('conflict');
    expect(await rpc('bookmark_pilot_list_shares($1,$2)',[hash,0])).toBeNull();
    const page=await rpc('bookmark_pilot_list_shares($1,$2)',['worker',0]);
    expect(page).toMatchObject([{event_id:id,post_id:'42',owner_user_id:'123',seq:'1',item:null}]);
    await db.exec(`INSERT INTO bookmark_pilot_bookmarks(id,title,text,ai_summary,raw_links) VALUES ('42','unclassified','text',null,'[{"url":"https://example.org"}]')`);
    expect(await rpc('bookmark_pilot_list_shares($1,$2)',['worker',0])).toMatchObject([
      {item:{id:'42',title:'unclassified',external_urls:['https://example.org']}}]);
    await db.exec(await readFile('supabase/migrations/202611250002_private_context.sql','utf8'));
    const contextHash='b'.repeat(64);
    expect(await rpc('bookmark_pilot_issue_social_token($1,$2,$3)',['123',contextHash,'context_read'])).toBe(true);
    const context=(token:string,revision='0')=>rpc('bookmark_pilot_read_context($1,$2)',[token,revision]) as Promise<
      {id:string;revision:string;primary_category:string;ai_summary:string;text_truncated:boolean}[]>;
    expect(await context(hash)).toBeNull();
    expect(await context('worker')).toBeNull();
    expect(await context(contextHash)).toMatchObject([{id:'42'}]); // predates trigger
    await db.exec(`UPDATE bookmark_pilot_bookmarks SET last_seen_at='2026-11-25T00:00:00.123456Z';
      INSERT INTO bookmark_pilot_bookmarks(id,last_seen_at,primary_category)
        SELECT generate_series(100,159)::text,'2026-11-25T00:00:00.123457Z','Personal';`);
    let cursor='0';
    const seen=new Set<string>();
    for (;;) {
      const rows=await context(contextHash,cursor);
      for (const row of rows.slice(0,16)) {seen.add(row.id);cursor=row.revision;}
      if (rows.length<=16) break;
    }
    expect(seen.size).toBe(61);
    await db.exec(`UPDATE bookmark_pilot_bookmarks SET primary_category='Personal' WHERE id='42';
      UPDATE bookmark_pilot_bookmarks SET ai_summary='revised',ai_tags=ARRAY['later'] WHERE id='101';
      INSERT INTO bookmark_pilot_bookmarks(id,last_seen_at,text) VALUES ('9','2020-01-01',repeat('x',12001));`);
    const changed=await context(contextHash,cursor);
    expect(changed).toMatchObject([{id:'42',primary_category:'Personal'},{id:'101',ai_summary:'revised'},{id:'9',text_truncated:true}]);
    await db.exec("UPDATE bookmark_pilot_bookmarks SET ai_summary=ai_summary WHERE id='101'");
    expect(await context(contextHash,changed[2].revision)).toEqual([]);
    expect(await send(contextHash,'43')).toBe('denied');
    await db.exec("UPDATE bookmark_pilot_social_bridge_tokens SET revoked_at=now() WHERE scope='share_execute'");
    expect(await send(hash,'42')).toBe('denied');
  } finally { await db.close(); }
},30000);
