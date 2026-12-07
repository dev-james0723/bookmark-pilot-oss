import { describe,expect,it } from 'vitest';
import { multiSyncPolicy,pollIsDue,runMultiXSync,policyFromOwnerControl,type MultiSyncPolicy } from '../lib/x-multi';
import type { SyncState,OwnerXMonitoringControl } from '../lib/store';
import type { XTokenBundle } from '../lib/x-oauth';

const policy:MultiSyncPolicy={
  enabled:true,billingApproved:true,providerSpendGuardConfirmed:true,
  requestCapPerDay:30,minIntervalMinutes:5,maxPagesPerAccount:1,
};

function fake(accounts=['111111','222222']) {
  const requests:string[]=[];
  const requestPageSizes:number[]=[];
  const saves:string[]=[];
  const upserts=new Set<string>();
  const states=new Map<string,SyncState>();
  const locks:string[]=[];
  const released:string[]=[];
  const refreshes:string[]=[];
  const accountTokens=new Map<string,{userId:string;username:string;token:XTokenBundle}>(accounts.map((id)=>[id,{userId:id,username:'x'+id,
    token:{accessToken:'access-'+id,refreshToken:'refresh-'+id,
      expiresAt:1800000000000,scope:'tweet.read bookmark.read users.read offline.access'}}]));
  for (const id of accounts)
    states.set(id,{id,cursor:null,bootstrap_complete:false,
      last_started_at:null,last_completed_at:null,last_success_at:null,
      last_error:null,synced_count:0});
  let budgetAvailable=true;
  let failId='';
  let busyId='';
  const dependencies={
    now:()=>new Date('2026-11-22T22:00:00Z'),
    listAccounts:async()=>accounts.map((user_id)=>({
      user_id,username:'x'+user_id,enabled:true,updated_at:'',
      linked_at:'',sync:null,
    })),
    getAccount:async(id:string)=>accountTokens.get(id)??null,
    saveAccount:async(c:{userId:string;username:string;token:XTokenBundle})=>{refreshes.push(c.userId);accountTokens.set(c.userId,c);},
    getState:async(id:string)=>({...states.get(id)}),
    saveState:async(id:string,state:Partial<SyncState>)=>{states.set(id,{...states.get(id)!,...state});},
    claim:async(id:string,_token:string)=>{locks.push(id);return id!==busyId;},
    release:async(id:string,_token:string)=>{released.push(id);return true;},
    takeBudget:async(_cap:number)=>budgetAvailable,
    fetchPage:async(_token:string,id:string,_cursor:string|null|undefined,_size:number)=>{
      requests.push(id);
      requestPageSizes.push(_size);
      if (id===failId)throw new Error('X_BOOKMARKS_FAILED_429');
      return {data:[{id:'999000',text:'A new UI design system and agent MCP harness'}],
        meta:{result_count:1}};
    },
    upsert:async(rows:Array<{id:string}>)=>{
      let changed=0;
      for(const r of rows){if(!upserts.has(r.id)){upserts.add(r.id);changed++;}}
      return {changed};
    },
    recordSaves:async(id:string,ids:string[])=>{saves.push(id+':'+ids.join(','));},
    uuid:()=> '11111111-1111-4111-a111-111111111111',
    config:()=>({clientId:'fixture-client',clientSecret:'fixture-secret'}),
    refresh:async(r:string,_cid:string,_secret:string)=>({
      accessToken:'refreshed-'+r,refreshToken:'new-'+r,
      expiresAt:1800000000000,scope:'tweet.read bookmark.read users.read offline.access',
    }),
  };
  return {deps:dependencies as unknown as Parameters<typeof runMultiXSync>[1],
    requests,requestPageSizes,saves,upserts,states,locks,released,refreshes,accountTokens,
    setBudget(v:boolean){budgetAvailable=v;},
    setFailure(v:string){failId=v;},
    setBusy(v:string){busyId=v;},
  };
}

describe('two X accounts with independent OAuth, polling and provenance',()=>{
  it('never calls X API unless all billing/cost and feature gates passed',async()=>{
    const t=fake();
    const result=await runMultiXSync({...policy,billingApproved:false},t.deps);
    expect(result.enabled).toBe(false);
    expect(result.reason).toBe('owner-billing-approval-required');
    expect(t.requests).toEqual([]);
    expect(multiSyncPolicy({} as NodeJS.ProcessEnv).enabled).toBe(false);
    expect(multiSyncPolicy({...process.env,X_MULTI_ACCOUNT_SYNC_ENABLED:'true',
      X_MULTI_REQUESTS_PER_DAY:'0'}).requestCapPerDay).toBe(0);
  });
  it('instant event probes newest page without clobbering historical bootstrap cursor',async()=>{
    const t=fake();
    t.states.get('111111')!.cursor='historic-next-page';
    t.states.get('222222')!.cursor='different-historic-next-page';
    const result=await runMultiXSync(policy,t.deps,{instantProbe:true});
    expect(result.accounts.every(x=>x.status==='ok')).toBe(true);
    expect(t.states.get('111111')!.cursor).toBe('historic-next-page');
    expect(t.states.get('222222')!.cursor).toBe('different-historic-next-page');
    expect(t.states.get('111111')!.bootstrap_complete).toBe(false);
    expect(t.requests).toEqual(['111111','222222']);
    const second=await runMultiXSync(policy,t.deps,{instantProbe:true});
    expect(second.accounts.map(x=>x.reason)).toEqual(['interval','interval']);
    expect(t.requests).toHaveLength(2);
  });
  it('same post in both identities is deduped globally but has two account provenance links',async()=>{
    const t=fake();
    const result=await runMultiXSync(policy,t.deps);
    expect(result.enabled).toBe(true);
    expect(result.accounts.map(x=>[x.accountId,x.status])).toEqual([
      ['111111','ok'],['222222','ok'],
    ]);
    expect(t.requests).toEqual(['111111','222222']);
    expect(t.requestPageSizes).toEqual([10,10]);
    expect(t.saves).toEqual(['111111:999000','222222:999000']);
    expect(t.upserts.size).toBe(1);
    expect(result.accounts.map(x=>x.changed)).toEqual([1,0]);
    expect(t.states.get('111111').last_success_at).toBeTruthy();
    expect(t.states.get('222222').last_success_at).toBeTruthy();
    expect(t.released).toEqual(['111111','222222']);
  });
  it('one account API error does not stop second account or expose tokens',async()=>{
    const t=fake();
    t.setFailure('111111');
    const result=await runMultiXSync(policy,t.deps);
    expect(result.accounts.map(x=>x.status)).toEqual(['error','ok']);
    expect(result.accounts[0].reason).toBe('X_BOOKMARKS_FAILED_429');
    expect(JSON.stringify(result)).not.toContain('access-');
    expect(t.states.get('111111').last_error).toBe('X_BOOKMARKS_FAILED_429');
    expect(t.states.get('222222').last_success_at).toBeTruthy();
    expect(t.released).toEqual(['111111','222222']);
  });
  it('concurrent lease prevents double-sync for an account',async()=>{
    const t=fake();
    t.setBusy('111111');
    const result=await runMultiXSync(policy,t.deps);
    expect(result.accounts.map(x=>x.status)).toEqual(['busy','ok']);
    expect(t.requests).toEqual(['222222']);
    expect(t.released).toEqual(['222222']);
  });
  it('budget denial never falsely updates last success',async()=>{
    const t=fake();
    t.setBudget(false);
    const result=await runMultiXSync(policy,t.deps);
    expect(result.accounts.map(x=>x.status)).toEqual(['skipped','skipped']);
    expect(t.requests).toEqual([]);
    expect(t.states.get('111111').last_success_at).toBeNull();
    expect(t.states.get('222222').last_success_at).toBeNull();
    expect(t.states.get('111111').last_error).toBe('DAILY_REQUEST_BUDGET_EXHAUSTED');
  });
  it('token refresh only replaces its own account credential',async()=>{
    const t=fake();
    t.accountTokens.get('111111')!.token.expiresAt=1000;
    await runMultiXSync(policy,t.deps);
    expect(t.refreshes).toEqual(['111111']);
    expect(t.accountTokens.get('222222')!.token.accessToken).toBe('access-222222');
  });
  it('poll due math retains per-account timing and no immediate repeated call',()=>{
    const now=new Date('2026-11-22T22:00:00Z');
    expect(pollIsDue('2026-11-22T21:57:00Z',now,5)).toBe(false);
    expect(pollIsDue('2026-11-22T21:54:00Z',now,5)).toBe(true);
    expect(pollIsDue(null,now,5)).toBe(true);
  });
  it('refuses more than two accounts even if DB unexpectedly contains extras',async()=>{
    const t=fake(['111111','222222','333333']);
    const r=await runMultiXSync(policy,t.deps);
    expect(r.enabled).toBe(false);
    expect(r.reason).toBe('account-count-exceeds-two');
    expect(t.requests).toEqual([]);
  });
});

describe('owner-controlled X monetary permission policy',()=>{
  const base:OwnerXMonitoringControl={
    enabled:false,
    owner_attested_console_spend_limit_usd:null,
    owner_attested_auto_recharge_off:false,
    owner_approved_at:null,
    min_interval_minutes:5,
    daily_request_cap:576,
    max_pages_per_account:1,
    updated_at:null,
  };
  it('defaults OFF even with substantial request capacity',()=>{
    const result=policyFromOwnerControl(base);
    expect(result.enabled).toBe(false);
    expect(result.requestCapPerDay).toBe(0);
  });
  it('refuses paid reads without original-owner approval and auto-recharge-off confirmation',()=>{
    expect(policyFromOwnerControl({...base,enabled:true}).enabled).toBe(false);
    expect(policyFromOwnerControl({...base,enabled:true,
      owner_approved_at:'2026-11-23T01:00:00Z',
      owner_attested_console_spend_limit_usd:5}).enabled).toBe(false);
  });
  it('accepts one explicitly attested provider limit within US$1–10',()=>{
    const active=policyFromOwnerControl({
      ...base,enabled:true,owner_approved_at:'2026-11-23T01:00:00Z',
      owner_attested_console_spend_limit_usd:5,
      owner_attested_auto_recharge_off:true,daily_request_cap:2,
    });
    expect(active).toMatchObject({
      enabled:true,billingApproved:true,providerSpendGuardConfirmed:true,
      minIntervalMinutes:5,requestCapPerDay:2,maxPagesPerAccount:1,
    });
  });
  it('allows explicit unlimited spending sentinel without a fixed USD cap',()=>{
    const active=policyFromOwnerControl({
      ...base,enabled:true,owner_approved_at:'2026-11-23T01:00:00Z',
      owner_attested_console_spend_limit_usd:0,owner_attested_auto_recharge_off:true,
      daily_request_cap:576,
    });
    expect(active.enabled).toBe(true);
    expect(active.requestCapPerDay).toBe(576);
    expect(active.billingApproved).toBe(true);
  });
  it('refuses excessive spending cap, invalid cadence and invalid request budget',()=>{
    const verified={...base,enabled:true,owner_approved_at:'2026-11-23T01:00:00Z',
      owner_attested_console_spend_limit_usd:5,
      owner_attested_auto_recharge_off:true};
    expect(policyFromOwnerControl({...verified,owner_attested_console_spend_limit_usd:100}).enabled).toBe(false);
    expect(policyFromOwnerControl({...verified,min_interval_minutes:1}).enabled).toBe(false);
    expect(policyFromOwnerControl({...verified,daily_request_cap:99999}).enabled).toBe(false);
  });
});
