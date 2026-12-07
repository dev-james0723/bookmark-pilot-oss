import { beforeAll,afterAll,describe,it,expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const db=new PGlite();
const owner='owner-x',threadId='11111111-1111-4111-8111-111111111111',runId='22222222-2222-4222-8222-222222222222';
const tables=['threads','runs','messages','events'].map(n=>'bookmark_pilot_agent_'+n);
beforeAll(async()=>{
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role;');
  await db.exec('alter default privileges in schema public grant all on tables to service_role;');
  await db.exec(readFileSync('supabase/migrations/20260927044609_bookmark_agent_x_runtime.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/20260927060523_bookmark_agent_x_runtime_privileges.sql','utf8'));
  await db.query('insert into bookmark_pilot_agent_threads(id,owner_id,title) values ($1,$2,$3)',[threadId,owner,'Test thread']);
  await db.query('insert into bookmark_pilot_agent_runs(id,owner_id,thread_id,request_id,request_hash,trace_id) values ($1,$2,$3,$1,$4,$5)',[runId,owner,threadId,'hash','ax_'+'a'.repeat(32)]);
});
afterAll(()=>db.close());
describe('Actual Agent X SQL/RLS in local PostgreSQL (PGlite)',()=>{
  it('enables RLS on every runtime table and browser roles have no grants',async()=>{const {rows}=await db.query<{relname:string;relrowsecurity:boolean}>("select relname,relrowsecurity from pg_class where relname=any($1)",[tables]);expect(rows).toHaveLength(4);expect(rows.every(r=>r.relrowsecurity)).toBe(true);
    for(const role of ['anon','authenticated'])for(const table of tables){const {rows}=await db.query<{allowed:boolean}>('select has_table_privilege($1,$2,$3) as allowed',[role,table,'SELECT']);expect(rows[0].allowed).toBe(false);}});
  it('denies select/insert/update/delete through actual client roles',async()=>{for(const role of ['anon','authenticated']){await db.exec('set role '+role);try{for(const sql of ["select * from bookmark_pilot_agent_threads","insert into bookmark_pilot_agent_threads(id,owner_id,title) values(gen_random_uuid(),'other','x')","update bookmark_pilot_agent_threads set title='x'","delete from bookmark_pilot_agent_threads"]){await expect(db.query(sql)).rejects.toThrow(/permission denied/);}}finally{await db.exec('reset role');}}});
  it('RLS still denies clients if future code accidentally grants table privileges',async()=>{await db.exec('grant select,insert,update,delete on bookmark_pilot_agent_threads to authenticated; set role authenticated');try{expect((await db.query('select * from bookmark_pilot_agent_threads')).rows).toHaveLength(0);await expect(db.query("insert into bookmark_pilot_agent_threads(id,owner_id,title) values(gen_random_uuid(),'other','x')")).rejects.toThrow(/row-level security/);expect((await db.query("update bookmark_pilot_agent_threads set title='x' returning id")).rows).toHaveLength(0);expect((await db.query('delete from bookmark_pilot_agent_threads returning id')).rows).toHaveLength(0);}finally{await db.exec('reset role; revoke all on bookmark_pilot_agent_threads from authenticated');}});
  it('private service role can write/read but cannot delete runtime records',async()=>{await db.exec('set role service_role');try{expect((await db.query('select * from bookmark_pilot_agent_runs')).rows).toHaveLength(1);await db.query("update bookmark_pilot_agent_runs set status='running' where id=$1",[runId]);await expect(db.query('delete from bookmark_pilot_agent_runs')).rejects.toThrow(/permission denied/);}finally{await db.exec('reset role');}});
  it('composite foreign keys reject cross-owner run/thread references',async()=>{await expect(db.query("insert into bookmark_pilot_agent_runs(id,owner_id,thread_id,request_id,request_hash,trace_id,status) values(gen_random_uuid(),'other',$1,gen_random_uuid(),'hash',$2,'failed')",[threadId,'ax_'+'b'.repeat(32)])).rejects.toThrow(/foreign key/);});
  it('one active run per thread and operation keys are durable unique constraints',async()=>{await expect(db.query("insert into bookmark_pilot_agent_runs(id,owner_id,thread_id,request_id,request_hash,trace_id) values(gen_random_uuid(),$1,$2,gen_random_uuid(),'hash',$3)",[owner,threadId,'ax_'+'c'.repeat(32)])).rejects.toThrow(/duplicate key/);
    const insert="insert into bookmark_pilot_agent_events(owner_id,run_id,seq,event_type,operation_key,operation_state) values($1,$2,1000,'mutation.reserved',$3,'reserved')";await db.query(insert,[owner,runId,runId+':action.create']);await expect(db.query(insert,[owner,runId,runId+':action.create'])).rejects.toThrow(/duplicate key/);});
});
