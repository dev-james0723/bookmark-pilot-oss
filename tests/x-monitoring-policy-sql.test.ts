import { describe,expect,it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

describe('owner-only X API monetary consent migration',()=>{
  it('starts disabled and enforces the verified-original-owner and US$1–10 attestation rules',async()=>{
    const db=new PGlite();
    try{
      await db.waitReady;
      for(const role of ['anon','authenticated','service_role'])
        await db.exec('CREATE ROLE '+role+';');
      await db.exec(
        'CREATE TABLE public.bookmark_pilot_x_connection('+
        'id text PRIMARY KEY,user_id text NOT NULL,username text NOT NULL,'+
        'token_envelope text NOT NULL,updated_at timestamptz DEFAULT now());'+
        "INSERT INTO public.bookmark_pilot_x_connection(id,user_id,username,token_envelope)"+
        "VALUES('owner','111111','james','original-owner-encrypted-token');"
      );
      const file=resolve('supabase/migrations/20261123023825_owner_x_monitoring_control.sql');
      const ddl=await readFile(file,'utf8');
      await db.exec(ddl);
      const initial=await db.query('SELECT enabled,owner_approved_at FROM public.bookmark_pilot_x_monitoring_control');
      expect(initial.rows[0]).toMatchObject({enabled:false,owner_approved_at:null});

      const badOwner=await db.query(
        'SELECT public.bookmark_pilot_update_x_monitoring_control($1,$2,$3,$4,$5,$6) AS ok',
        ['222222',true,5,true,5,2]);
      expect(badOwner.rows[0]).toMatchObject({ok:false});

      const noProviderGuard=await db.query(
        'SELECT public.bookmark_pilot_update_x_monitoring_control($1,$2,$3,$4,$5,$6) AS ok',
        ['111111',true,5,false,5,2]);
      expect(noProviderGuard.rows[0]).toMatchObject({ok:false});

      const tooHigh=await db.query(
        'SELECT public.bookmark_pilot_update_x_monitoring_control($1,$2,$3,$4,$5,$6) AS ok',
        ['111111',true,50,true,5,2]);
      expect(tooHigh.rows[0]).toMatchObject({ok:false});

      const trial=await db.query(
        'SELECT public.bookmark_pilot_update_x_monitoring_control($1,$2,$3,$4,$5,$6) AS ok',
        ['111111',true,5,true,5,2]);
      expect(trial.rows[0]).toMatchObject({ok:true});
      const active=await db.query('SELECT enabled,owner_attested_console_spend_limit_usd,owner_attested_auto_recharge_off,daily_request_cap,owner_approved_at FROM public.bookmark_pilot_x_monitoring_control');
      expect(active.rows[0]).toMatchObject({
        enabled:true,owner_attested_auto_recharge_off:true,daily_request_cap:2,
      });
      expect(Number((active.rows[0] as {owner_attested_console_spend_limit_usd:string}).owner_attested_console_spend_limit_usd)).toBe(5);
      expect(active.rows[0]).toHaveProperty('owner_approved_at');

      const unlimitedDDL=await readFile(resolve('supabase/migrations/20261123035900_owner_x_unlimited_spending.sql'),'utf8');
      await db.exec(unlimitedDDL);
      const unlimited=await db.query(
        'SELECT public.bookmark_pilot_update_x_monitoring_control($1,$2,$3,$4,$5,$6) AS ok',
        ['111111',true,0,true,5,576]);
      expect(unlimited.rows[0]).toMatchObject({ok:true});
      const unlimitedRow=await db.query('SELECT owner_attested_console_spend_limit_usd,daily_request_cap FROM public.bookmark_pilot_x_monitoring_control');
      expect(Number((unlimitedRow.rows[0] as {owner_attested_console_spend_limit_usd:string}).owner_attested_console_spend_limit_usd)).toBe(0);
      expect(unlimitedRow.rows[0]).toHaveProperty('daily_request_cap',576);

      const disabled=await db.query(
        'SELECT public.bookmark_pilot_update_x_monitoring_control($1,$2,$3,$4,$5,$6) AS ok',
        ['111111',false,0,false,5,2]);
      expect(disabled.rows[0]).toMatchObject({ok:true});
      const off=await db.query('SELECT enabled,owner_approved_at FROM public.bookmark_pilot_x_monitoring_control');
      expect(off.rows[0]).toMatchObject({enabled:false,owner_approved_at:null});

      const acl=await db.query(
        "SELECT relrowsecurity FROM pg_class WHERE relname='bookmark_pilot_x_monitoring_control'");
      expect(acl.rows[0]).toMatchObject({relrowsecurity:true});
      const noPublic=await db.query(
        "SELECT has_function_privilege('anon','public.bookmark_pilot_update_x_monitoring_control(text,boolean,numeric,boolean,integer,integer)','EXECUTE') AS can_change");
      expect(noPublic.rows[0]).toMatchObject({can_change:false});
    }finally{await db.close();}
  },30000);
});
