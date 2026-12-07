import { describe,expect,it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

describe('additive two-X-account SQL migration',()=>{
  it('preserves original owner, separates per-user state and prevents duplicate/cost races',async()=>{
    const db=new PGlite();
    try{
      await db.waitReady;
      for(const role of ['anon','authenticated','service_role'])
        await db.exec('CREATE ROLE '+role+';');
      await db.exec(
        'CREATE TABLE public.bookmark_pilot_x_connection('+
        'id text PRIMARY KEY,user_id text NOT NULL,username text NOT NULL,'+
        'token_envelope text NOT NULL,updated_at timestamptz DEFAULT now());'+
        'CREATE TABLE public.bookmark_pilot_sync_state('+
        'id text PRIMARY KEY,cursor text,bootstrap_complete boolean DEFAULT false,'+
        'last_started_at timestamptz,last_completed_at timestamptz,'+
        'last_success_at timestamptz,last_error text,synced_count integer DEFAULT 0);'+
        'CREATE TABLE public.bookmark_pilot_bookmarks(id text PRIMARY KEY);'
      );
      await db.query(
        'INSERT INTO public.bookmark_pilot_x_connection(id,user_id,username,token_envelope)'+
        ' VALUES ($1,$2,$3,$4)',
        ['owner','111111','first-account','opaque-encrypted-original-owner-envelope-xxxxxxxx']);
      await db.exec(
        "INSERT INTO public.bookmark_pilot_sync_state(id,cursor,bootstrap_complete,synced_count)"+
        " VALUES('owner','older-cursor',false,51);"+
        "INSERT INTO public.bookmark_pilot_bookmarks(id)VALUES('999000');"
      );
      const migration=await readFile(resolve('supabase/migrations/202611220001_x_multi_account_sync.sql'),'utf8');
      await db.exec(migration);
      const original=await db.query<{user_id:string;username:string;token_envelope:string}>('SELECT user_id,username,token_envelope FROM public.bookmark_pilot_x_accounts');
      expect(original.rows).toHaveLength(1);
      expect(original.rows[0]).toMatchObject({user_id:'111111',username:'first-account'});
      expect(original.rows[0].token_envelope).toContain('opaque-encrypted');
      let s=await db.query('SELECT user_id,cursor,synced_count FROM public.bookmark_pilot_x_account_sync');
      expect(s.rows[0]).toMatchObject({user_id:'111111',cursor:'older-cursor',synced_count:51});
      const add=await db.query('SELECT public.bookmark_pilot_save_x_account($1,$2,$3) as result',
         ['222222','second-account','opaque-second-encrypted-token-xxxxxxxxxx']);
      expect(add.rows[0]).toMatchObject({result:'saved'});
      const third=await db.query('SELECT public.bookmark_pilot_save_x_account($1,$2,$3) as result',
         ['333333','third-account','opaque-third-token-xxxxxxxxxxxxxxxxxxxx']);
      expect(third.rows[0]).toMatchObject({result:'account_limit_reached'});
      const count=await db.query('SELECT count(*)::int as n FROM public.bookmark_pilot_x_accounts');
      expect(count.rows[0]).toEqual({n:2});
      await db.query('UPDATE public.bookmark_pilot_x_account_sync SET cursor=$1 WHERE user_id=$2',
        ['account-two-cursor','222222']);
      s=await db.query('SELECT user_id,cursor FROM public.bookmark_pilot_x_account_sync ORDER BY user_id');
      expect(s.rows).toMatchObject([{user_id:'111111',cursor:'older-cursor'},
                                     {user_id:'222222',cursor:'account-two-cursor'}]);
      await db.query('SELECT public.bookmark_pilot_record_x_account_saves($1,$2)',
                     ['111111',['999000']]);
      await db.query('SELECT public.bookmark_pilot_record_x_account_saves($1,$2)',
                     ['222222',['999000']]);
      const members=await db.query('SELECT user_id,bookmark_id FROM public.bookmark_pilot_x_account_saves ORDER BY user_id');
      expect(members.rows).toMatchObject([
        {user_id:'111111',bookmark_id:'999000'},
        {user_id:'222222',bookmark_id:'999000'},
      ]);
      const lease1=await db.query('SELECT public.bookmark_pilot_claim_x_lease($1,$2,180) AS ok',
                ['111111','a1111111-1111-4111-a111-111111111111']);
      expect(lease1.rows[0]).toMatchObject({ok:true});
      const lease2=await db.query('SELECT public.bookmark_pilot_claim_x_lease($1,$2,180) AS ok',
                ['111111','a2222222-2222-4222-a222-222222222222']);
      expect(lease2.rows[0]).toMatchObject({ok:false});
      const release=await db.query('SELECT public.bookmark_pilot_release_x_lease($1,$2) AS ok',
                ['111111','a1111111-1111-4111-a111-111111111111']);
      expect(release.rows[0]).toMatchObject({ok:true});
      const budget1=await db.query('SELECT public.bookmark_pilot_take_x_request_budget(2) AS ok');
      const budget2=await db.query('SELECT public.bookmark_pilot_take_x_request_budget(2) AS ok');
      const budget3=await db.query('SELECT public.bookmark_pilot_take_x_request_budget(2) AS ok');
      expect([budget1.rows[0],budget2.rows[0],budget3.rows[0]]).toEqual([
        {ok:true},{ok:true},{ok:false},
      ]);
      const secretHash='a'.repeat(64);
      const issue=await db.query('SELECT public.bookmark_pilot_issue_social_token($1,$2,$3) AS ok',
        ['111111',secretHash,'read_wake']);
      expect(issue.rows[0]).toMatchObject({ok:true});
      const unauthorized=await db.query('SELECT public.bookmark_pilot_issue_social_token($1,$2,$3) AS ok',
        ['222222','b'.repeat(64),'read']);
      expect(unauthorized.rows[0]).toMatchObject({ok:false});
      const verify=await db.query('SELECT public.bookmark_pilot_verify_social_token($1) AS scope',[secretHash]);
      expect(verify.rows[0]).toMatchObject({scope:'read_wake'});
      const revoked=await db.query('SELECT public.bookmark_pilot_revoke_social_token($1,$2) AS ok',
        ['111111',secretHash]);
      expect(revoked.rows[0]).toMatchObject({ok:true});
      const afterRevoke=await db.query('SELECT public.bookmark_pilot_verify_social_token($1) AS scope',[secretHash]);
      expect(afterRevoke.rows[0]).toMatchObject({scope:null});
      await db.query('SELECT public.bookmark_pilot_issue_social_token($1,$2,$3)',
        ['111111','c'.repeat(64),'read']);
      const revokeAll=await db.query('SELECT public.bookmark_pilot_revoke_all_social_tokens($1) AS count',['111111']);
      expect(revokeAll.rows[0]).toMatchObject({count:1});
      const afterAll=await db.query('SELECT public.bookmark_pilot_verify_social_token($1) AS scope',['c'.repeat(64)]);
      expect(afterAll.rows[0]).toMatchObject({scope:null});
      const legacy=await db.query("SELECT user_id,token_envelope FROM public.bookmark_pilot_x_connection WHERE id='owner'");
      expect(legacy.rows[0]).toMatchObject({
        user_id:'111111',token_envelope:'opaque-encrypted-original-owner-envelope-xxxxxxxx',
      });
    }finally{await db.close();}
  },30000);
});
