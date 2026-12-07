/**
 * Multi-account X Bookmark polling. Uses one existing Bookmark Pilot X OAuth App,
 * two isolated user token envelopes and per-user cursor/lease state.
 *
 * A "Save" is NOT a webhook: official X Bookmark API supports polling only.
 * No paid API request happens unless explicit cost gates are configured.
 */
import { randomUUID } from 'node:crypto';
import { normalizePage } from './domain';
import { fetchBookmarksPage,refreshAccessToken } from './x-oauth';
import {
  listStoredXAccounts, getStoredXAccount,saveStoredXAccount,
  getOwnerXMonitoringControl,type OwnerXMonitoringControl,
  getXAccountSyncState,saveXAccountSyncState,claimXAccountSync,
  releaseXAccountSync,takeXRequestBudget,recordXAccountSaves,upsertBookmarks,
} from './store';
import { syncStateStarted,syncStateSucceeded,syncStateFailed } from './sync';

// Limit the value of each metered X read, even during an owner-approved trial.
const X_SAFE_RESULTS_PER_PAGE=10;

export type MultiSyncPolicy={
  enabled:boolean;
  billingApproved:boolean;
  providerSpendGuardConfirmed:boolean;
  requestCapPerDay:number;
  minIntervalMinutes:number;
  maxPagesPerAccount:number;
  maxAccounts?:number;
};

export function multiSyncPolicy(env:NodeJS.ProcessEnv=process.env):MultiSyncPolicy {
  const cap=Number(env.X_MULTI_REQUESTS_PER_DAY ?? 0);
  const interval=Number(env.X_MULTI_MIN_INTERVAL_MINUTES ?? 5);
  const pages=Number(env.X_MULTI_MAX_PAGES_PER_ACCOUNT ?? 1);
  const maxAccountsRaw=env.X_MAX_ACCOUNTS?Number(env.X_MAX_ACCOUNTS):2;
  const maxAccounts=Number.isInteger(maxAccountsRaw)&&maxAccountsRaw>=1&&maxAccountsRaw<=50?maxAccountsRaw:2;
  return {
    enabled:env.X_MULTI_ACCOUNT_SYNC_ENABLED==='true',
    billingApproved:env.X_MULTI_ACCOUNT_BILLING_APPROVED==='true',
    providerSpendGuardConfirmed:env.X_MULTI_PROVIDER_SPEND_GUARD_CONFIRMED==='true',
    requestCapPerDay:Number.isInteger(cap)&&cap>=1&&cap<=600?cap:0,
    minIntervalMinutes:Number.isInteger(interval)&&interval>=5&&interval<=1440?interval:5,
    maxPagesPerAccount:Number.isInteger(pages)&&pages>=1&&pages<=3?pages:1,
    maxAccounts,
  };
}

/**
 * Server-side source of truth for metered X polling. The Vercel connector is
 * currently unable to manage Production env settings (403); do not bypass
 * that permission. Explicitly use only the original owner's signed consent
 * recorded in the service-role-only database.
 *
 * An owner attestation is NOT independent proof of the X Developer Console
 * spending cap. The official provider remains the financial safeguard.
 */
export function policyFromOwnerControl(row:OwnerXMonitoringControl):MultiSyncPolicy {
  const cap=Number(row.daily_request_cap);
  const interval=Number(row.min_interval_minutes);
  const pages=Number(row.max_pages_per_account);
  const dollars=Number(row.owner_attested_console_spend_limit_usd);
  const consent=Boolean(row.owner_approved_at &&
    Number.isFinite(Date.parse(row.owner_approved_at)));
  const ownerAttested=consent && row.owner_attested_auto_recharge_off===true
    && Number.isFinite(dollars) && dollars>=0 && dollars<=10;
  const valid=ownerAttested && Number.isInteger(cap) && cap>=1 && cap<=600
    && Number.isInteger(interval) && interval>=5 && interval<=1440
    && Number.isInteger(pages) && pages>=1 && pages<=3;
  return {
    enabled:row.enabled===true && valid,
    billingApproved:consent,
    providerSpendGuardConfirmed:ownerAttested,
    requestCapPerDay:valid?cap:0,
    minIntervalMinutes:valid?interval:5,
    maxPagesPerAccount:valid?pages:1,
  };
}

export async function loadOwnerXMonitoringPolicy():Promise<MultiSyncPolicy> {
  return policyFromOwnerControl(await getOwnerXMonitoringControl());
}

export type AccountResult={
  accountId:string;status:'ok'|'busy'|'skipped'|'blocked'|'error';
  pages:number;changed:number;reason?:string;
};

type MultiDependencies={
  now:()=>Date;
  listAccounts:typeof listStoredXAccounts;
  getAccount:typeof getStoredXAccount;
  saveAccount:typeof saveStoredXAccount;
  getState:typeof getXAccountSyncState;
  saveState:typeof saveXAccountSyncState;
  claim:typeof claimXAccountSync;
  release:typeof releaseXAccountSync;
  takeBudget:typeof takeXRequestBudget;
  fetchPage:typeof fetchBookmarksPage;
  refresh:typeof refreshAccessToken;
  upsert:typeof upsertBookmarks;
  recordSaves:typeof recordXAccountSaves;
  uuid:()=>string;
  config:()=>{clientId:string|undefined;clientSecret:string|undefined};
};

const real:MultiDependencies={
  now:()=>new Date(),listAccounts:listStoredXAccounts,
  getAccount:getStoredXAccount,saveAccount:saveStoredXAccount,
  getState:getXAccountSyncState,saveState:saveXAccountSyncState,
  claim:claimXAccountSync,release:releaseXAccountSync,
  takeBudget:takeXRequestBudget,fetchPage:fetchBookmarksPage,
  refresh:refreshAccessToken,upsert:upsertBookmarks,
  recordSaves:recordXAccountSaves,uuid:randomUUID,
  config:()=>({clientId:process.env.X_CLIENT_ID,clientSecret:process.env.X_CLIENT_SECRET}),
};

function ready(policy:MultiSyncPolicy):string|null {
  if(!policy.enabled)return 'feature-flag-disabled';
  if(!policy.billingApproved)return 'owner-billing-approval-required';
  if(!policy.providerSpendGuardConfirmed)return 'provider-spending-guard-unverified';
  if(!policy.requestCapPerDay)return 'request-budget-required';
  return null;
}

export function pollIsDue(lastStarted:string|null,now:Date,minimumMinutes:number) {
  const at=lastStarted?Date.parse(lastStarted):NaN;
  return !Number.isFinite(at)||now.getTime()-at>=minimumMinutes*60_000;
}

function shortError(error:unknown) {
  // Do not write OAuth error bodies, Post text or credentials to a shared status.
  const raw=error instanceof Error?error.message:'UNKNOWN_ERROR';
  if (/^X_(?:BOOKMARKS_FAILED_\d+|CONFIG_REQUIRED|REFRESH_TOKEN_REQUIRED|ACCOUNT_ID_MISMATCH)/.test(raw)){
    return raw.slice(0,80);
  }
  if (/^STORE_REQUEST_FAILED_\d+$/.test(raw))return raw;
  return 'X_SYNC_TRANSIENT_ERROR';
}

export async function runMultiXSync(
  policy:MultiSyncPolicy=multiSyncPolicy(),
  deps:MultiDependencies=real,
  options:{instantProbe?:boolean}={}
):Promise<{enabled:boolean;accounts:AccountResult[];reason?:string}> {
  // A real observed browser action may inspect the newest page. This never
  // changes a historical bootstrap cursor, and cannot bypass X daily budget.
  const instantProbe=options.instantProbe===true;
  const blocked=ready(policy);
  if(blocked)return {enabled:false,accounts:[],reason:blocked};
  const maxAccounts = policy.maxAccounts ?? 2;
  const all=await deps.listAccounts();
  if(all.length>maxAccounts) return {enabled:false,accounts:[],reason:maxAccounts===2?'account-count-exceeds-two':'account-count-exceeds-limit'};
  const results:AccountResult[]=[];
  for(const account of all.filter(a=>a.enabled).slice(0,maxAccounts)) {
    const id=account.user_id;
    if(!/^\d{1,25}$/.test(id)){
      results.push({accountId:id,status:'blocked',pages:0,changed:0,reason:'invalid-account-identity'});
      continue;
    }
    const lease=deps.uuid();
    let acquired=false;
    try {acquired=await deps.claim(id,lease);}
    catch {
      results.push({accountId:id,status:'error',pages:0,changed:0,
                    reason:'X_SYNC_LEASE_UNAVAILABLE'});
      continue;
    }
    if(!acquired){
      results.push({accountId:id,status:'busy',pages:0,changed:0,reason:'lease-locked'});
      continue;
    }
    try {
      const state=await deps.getState(id);
      const now=deps.now();
      if(!pollIsDue(state.last_started_at,now,instantProbe?0.25:policy.minIntervalMinutes)){
        results.push({accountId:id,status:'skipped',pages:0,changed:0,reason:'interval'});
        continue;
      }
      const connection=await deps.getAccount(id);
      if(!connection||connection.userId!==id){
        results.push({accountId:id,status:'blocked',pages:0,changed:0,reason:'oauth-required'});
        continue;
      }
      let token=connection.token;
      if(token.expiresAt<=now.getTime()+60_000){
        const keys=deps.config();
        if(!keys.clientId||!keys.clientSecret||!token.refreshToken){
          results.push({accountId:id,status:'blocked',pages:0,changed:0,reason:'refresh-not-configured'});
          continue;
        }
        token=await deps.refresh(token.refreshToken,keys.clientId,keys.clientSecret);
        await deps.saveAccount({...connection,token});
      }
      let current=syncStateStarted({...state,id},now.toISOString());
      let cursor=instantProbe?null:!state.bootstrap_complete?state.cursor:null;
      await deps.saveState(id,current);
      let pages=0,changed=0,complete=false,budgetBlocked=false;
      try {
        while(pages<(instantProbe?1:policy.maxPagesPerAccount)) {
          const allowed=await deps.takeBudget(policy.requestCapPerDay);
          if(!allowed){
            // Preserve source cursor and prior successful sync; never claim a
            // successful poll when the provider was not called.
            budgetBlocked=true;
            results.push({accountId:id,status:'skipped',pages,changed,
                          reason:'daily-request-budget-exhausted'});
            break;
          }
          const payload=await deps.fetchPage(token.accessToken,id,cursor,X_SAFE_RESULTS_PER_PAGE);
          const normalized=normalizePage(payload,deps.now().toISOString());
          const stored=await deps.upsert(normalized.items);
          await deps.recordSaves(id,normalized.items.map(item=>item.id));
          pages++;
          changed+=stored.changed;
          cursor=normalized.next;
          if(!cursor||(state.bootstrap_complete&&stored.changed===0)){
            cursor=null;complete=true;break;
          }
        }
        if(budgetBlocked && pages===0){
          await deps.saveState(id,{...current,cursor,
            last_error:'DAILY_REQUEST_BUDGET_EXHAUSTED'});
          continue;
        }
        const finished=deps.now().toISOString();
        current=instantProbe?{
          ...current,cursor:state.cursor,bootstrap_complete:state.bootstrap_complete,
          last_completed_at:finished,last_success_at:finished,last_error:null,
          synced_count:(state.synced_count??0)+changed,
        }:syncStateSucceeded(current,{cursor,complete,finishedAt:finished,changed});
        await deps.saveState(id,current);
        if(!results.some(r=>r.accountId===id))
          results.push({accountId:id,status:'ok',pages,changed,
                      reason:complete?'page-coverage-complete':'cursor-persisted'});
      } catch(error) {
        await deps.saveState(id,syncStateFailed(current,instantProbe?state.cursor:cursor,error));
        results.push({accountId:id,status:'error',pages,changed,reason:shortError(error)});
      }
    } catch(error) {
      results.push({accountId:id,status:'error',pages:0,changed:0,reason:shortError(error)});
    } finally {
      await deps.release(id,lease).catch(()=>false);
    }
  }
  return {enabled:true,accounts:results};
}
