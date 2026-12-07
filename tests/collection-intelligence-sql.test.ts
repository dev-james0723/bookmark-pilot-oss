import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';

it('keeps collection state owner-bound, applies one CAS revision and rotates only narrow expiring tokens',async()=>{
  const db=new PGlite();
  try{
    await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE TABLE bookmark_pilot_x_connection(id text PRIMARY KEY,user_id text); INSERT INTO bookmark_pilot_x_connection VALUES ('owner','123');");
    const migration=await readFile('supabase/migrations/202611260001_collection_intelligence.sql','utf8');
    await db.exec(migration);
    await db.exec(migration); // Safe repeated deployment of additive DDL.
    const rpc=async(sql:string,args:unknown[]) => (await db.query<{result:unknown}>('SELECT '+sql+' AS result',args)).rows[0].result;
    const s={...emptyCollectionSnapshot(),revision:1};
    expect(await rpc('bookmark_collection_compare_set($1,$2,$3)',['123',0,JSON.stringify(s)])).toBe(true);
    expect(await rpc('bookmark_collection_compare_set($1,$2,$3)',['123',0,JSON.stringify(s)])).toBe(false);
    await expect(rpc('bookmark_collection_compare_set($1,$2,$3)',['999',1,JSON.stringify({...s,revision:2})])).rejects.toThrow(/owner-required/);
    await expect(rpc('bookmark_collection_compare_set($1,$2,$3)',['123',1,JSON.stringify({...s,revision:3})])).rejects.toThrow(/invalid-revision/);
    expect(await rpc('bookmark_collection_compare_set($1,$2,$3)',['123',1,JSON.stringify({...s,revision:2})])).toBe(true);
    await expect(rpc('bookmark_collection_compare_set($1,$2,$3)',['123',2,JSON.stringify({schemaVersion:1,revision:3})])).rejects.toThrow();
    const hash1='a'.repeat(64),hash2='b'.repeat(64);
    expect(await rpc('bookmark_collection_verify_token($1)',[hash1])).toBeNull();
    await expect(rpc('bookmark_collection_issue_token($1,$2)',['999',hash1])).rejects.toThrow(/owner-required/);
    expect(await rpc('bookmark_collection_issue_token($1,$2)',['123',hash1])).toBe(true);
    expect(await rpc('bookmark_collection_verify_token($1)',[hash1])).toBe('123');
    expect(await rpc('bookmark_collection_issue_token($1,$2)',['123',hash2])).toBe(true);
    expect(await rpc('bookmark_collection_verify_token($1)',[hash1])).toBeNull();
    expect(await rpc('bookmark_collection_verify_token($1)',[hash2])).toBe('123');
    await db.exec("UPDATE bookmark_collection_tokens SET expires_at=now()-interval '1 second'");
    expect(await rpc('bookmark_collection_verify_token($1)',[hash2])).toBeNull();
    await db.exec('SET ROLE anon');
    await expect(db.query('SELECT * FROM bookmark_collection_state')).rejects.toThrow(/permission denied/);
    await expect(rpc('bookmark_collection_compare_set($1,$2,$3)',['123',2,JSON.stringify({...s,revision:3})])).rejects.toThrow(/permission denied/);
    await db.exec('RESET ROLE');
    expect((await db.query<{revision:number}>('SELECT revision FROM bookmark_collection_state')).rows[0].revision).toBe(2);
  }finally{await db.close();}
},30000);
