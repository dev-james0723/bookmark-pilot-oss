import { seal, unseal } from './security';
import type { XTokenBundle } from './x-oauth';
import { collectBookmarkPages, validateBookmarkPage, type BookmarkPage } from './library-inventory';
import type { BookmarkRecord } from './agent-x/contracts';

type StoredConnection = {
  userId: string;
  username: string;
  token: XTokenBundle;
};

export type SyncState = {
  id: string;
  cursor: string | null;
  bootstrap_complete: boolean;
  last_started_at: string | null;
  last_completed_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  synced_count: number;
};

function config() {
  const url = process.env.SUPABASE_URL;
  const syncSecret = process.env.SUPABASE_SYNC_SECRET;
  const encryptionKey = process.env.TOKEN_ENCRYPTION_KEY;
  if (!url || !syncSecret) throw new Error('STORE_CONFIG_REQUIRED');
  return { url, syncSecret, encryptionKey };
}

async function store(action: string, payload: Record<string, unknown> = {}) {
  const { url, syncSecret } = config();
  const response = await fetch(url + '/functions/v1/bookmark-pilot-store', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-bookmark-sync-secret': syncSecret,
    },
    body: JSON.stringify({ action, ...payload }),
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) throw new Error('STORE_REQUEST_FAILED_' + response.status);
  return data;
}

export async function saveStoredConnection(connection: StoredConnection) {
  const { encryptionKey } = config();
  if (!encryptionKey) throw new Error('X_CONFIG_REQUIRED');
  const tokenEnvelope = seal(
    connection.token,
    encryptionKey,
    'bookmark-pilot:stored-x-token',
  );
  await store('save_connection', {
    user_id: connection.userId,
    username: connection.username,
    token_envelope: tokenEnvelope,
  });
}

export async function getStoredConnection(): Promise<StoredConnection | null> {
  const { encryptionKey } = config();
  if (!encryptionKey) throw new Error('X_CONFIG_REQUIRED');
  const result = await store('get_connection');
  if (!result.data) return null;
  return {
    userId: result.data.user_id,
    username: result.data.username,
    token: unseal(
      result.data.token_envelope,
      encryptionKey,
      'bookmark-pilot:stored-x-token',
    ) as XTokenBundle,
  };
}

export type XAccountOverview = {
  user_id: string;
  username: string;
  enabled: boolean;
  linked_at: string;
  updated_at: string;
  sync: {
    bootstrap_complete: boolean;
    last_success_at: string | null;
    last_error: string | null;
    synced_count: number;
    next_eligible_at: string | null;
  } | null;
};

export type OwnerXMonitoringControl={
  enabled:boolean;
  owner_attested_console_spend_limit_usd:number|null;
  owner_attested_auto_recharge_off:boolean;
  owner_approved_at:string|null;
  min_interval_minutes:number;
  daily_request_cap:number;
  max_pages_per_account:number;
  updated_at:string|null;
};

const DISABLED_X_MONITORING:OwnerXMonitoringControl={
  enabled:false,owner_attested_console_spend_limit_usd:null,
  owner_attested_auto_recharge_off:false,owner_approved_at:null,
  min_interval_minutes:5,daily_request_cap:576,max_pages_per_account:1,
  updated_at:null,
};

export async function getOwnerXMonitoringControl():Promise<OwnerXMonitoringControl> {
  const result=await store('get_x_monitoring_control');
  if(!result.data || typeof result.data!=='object')return DISABLED_X_MONITORING;
  const value=result.data as OwnerXMonitoringControl;
  return value;
}

export async function setOwnerXMonitoringControl(userId:string,settings:{
  enabled:boolean;spendLimitUsd:number;autoRechargeOffConfirmed:boolean;unlimitedSpending?:boolean;
  intervalMinutes:number;dailyRequestCap:number;
}):Promise<boolean> {
  if(!/^\d{1,25}$/.test(userId))throw new Error('X_MONITOR_OWNER_ID_INVALID');
  const result=await store('set_x_monitoring_control',{
    owner_user_id:userId,enabled:settings.enabled,
    spend_limit_usd:settings.spendLimitUsd,unlimited_spending:settings.unlimitedSpending===true,
    auto_recharge_off_confirmed:settings.autoRechargeOffConfirmed,
    interval_minutes:settings.intervalMinutes,
    daily_request_cap:settings.dailyRequestCap,
  });
  return result.saved===true;
}

export async function listStoredXAccounts(): Promise<XAccountOverview[]> {
  const result=await store('list_x_accounts');
  const rows=Array.isArray(result.data) ? result.data : [];
  return rows.map((item:XAccountOverview)=>({
    user_id:item.user_id,username:item.username,enabled:item.enabled,
    linked_at:item.linked_at,updated_at:item.updated_at,sync:item.sync,
  }));
}

export async function saveStoredXAccount(connection:StoredConnection):Promise<void> {
  const {encryptionKey}=config();
  if (!encryptionKey) throw new Error('X_CONFIG_REQUIRED');
  if (!/^\d{1,25}$/.test(connection.userId)) throw new Error('X_ACCOUNT_ID_INVALID');
  // Per-account encryption domain. Previously stored owner tokens use the
  // legacy domain only during migration read and are never leaked to clients.
  const envelope=seal(connection.token,encryptionKey,
    'bookmark-pilot:stored-x-token:'+connection.userId);
  await store('save_x_account',{
    user_id:connection.userId,username:connection.username,token_envelope:envelope,
  });
}

export async function getStoredXAccount(userId:string):Promise<StoredConnection|null> {
  const {encryptionKey}=config();
  if (!encryptionKey) throw new Error('X_CONFIG_REQUIRED');
  if (!/^\d{1,25}$/.test(userId)) throw new Error('X_ACCOUNT_ID_INVALID');
  const result=await store('get_x_account',{user_id:userId});
  const row=result.data;
  if (!row || row.enabled!==true) return null;
  if (row.user_id!==userId) throw new Error('X_ACCOUNT_ID_MISMATCH');
  let token:XTokenBundle;
  try {
    token=unseal(row.token_envelope,encryptionKey,
      'bookmark-pilot:stored-x-token:'+userId) as XTokenBundle;
  } catch {
    // Read compatibility for the one original owner envelope copied by the
    // additive SQL migration; the next refresh writes it in the new domain.
    token=unseal(row.token_envelope,encryptionKey,
      'bookmark-pilot:stored-x-token') as XTokenBundle;
  }
  return {userId:row.user_id,username:row.username,token};
}

export async function getXAccountSyncState(userId:string):Promise<SyncState> {
  if (!/^\d{1,25}$/.test(userId)) throw new Error('X_ACCOUNT_ID_INVALID');
  const {data}=await store('get_x_account_state',{user_id:userId});
  return data ?? {id:userId,user_id:userId,cursor:null,bootstrap_complete:false,
    last_started_at:null,last_completed_at:null,last_success_at:null,
    last_error:null,synced_count:0};
}

export async function saveXAccountSyncState(userId:string,state:Partial<SyncState>) {
  if (!/^\d{1,25}$/.test(userId)) throw new Error('X_ACCOUNT_ID_INVALID');
  const rest={...state};
  delete rest.id;
  await store('save_x_account_state',{user_id:userId,state:rest});
}

export async function claimXAccountSync(userId:string,leaseToken:string) {
  const result=await store('claim_x_account_sync',{user_id:userId,lease_token:leaseToken});
  return result.acquired===true;
}

export async function releaseXAccountSync(userId:string,leaseToken:string) {
  const result=await store('release_x_account_sync',{user_id:userId,lease_token:leaseToken});
  return result.released===true;
}

export async function takeXRequestBudget(dailyLimit:number) {
  const result=await store('take_x_request_budget',{daily_limit:dailyLimit});
  return result.allowed===true;
}

export async function recordXAccountSaves(userId:string,ids:string[]) {
  if (!ids.length)return;
  await store('record_x_account_saves',{user_id:userId,bookmark_ids:ids});
}

export type SocialFeedCandidate={
  id:string;source_url:string;title:string;text:string;primary_category:string;
  ai_title:string|null;ai_summary:string|null;ai_tags:string[];
  ai_related_projects:string[];topics:string[];projects:string[];
  first_seen_at:string;last_seen_at:string;analyzed_at:string|null;
};

export async function issueSocialFeedToken(ownerUserId:string,hash:string,
                                            scope:'read'|'read_wake'|'share_execute'|'context_read') {
  const result=await store('issue_social_bridge_token',{
    owner_user_id:ownerUserId,token_hash:hash,scope,
  });
  return result.issued===true;
}

export async function revokeAllSocialFeedTokens(ownerUserId:string):Promise<number> {
  if(!/^\d{1,25}$/.test(ownerUserId))throw new Error('INVALID_OWNER');
  const result=await store('revoke_all_social_bridge_tokens',{owner_user_id:ownerUserId});
  return Number(result.revoked)||0;
}

export async function verifySocialFeedToken(hash:string):Promise<'read'|'read_wake'|null> {
  const result=await store('verify_social_bridge_token',{token_hash:hash});
  return result.scope==='read'||result.scope==='read_wake'?result.scope:null;
}

export async function readProfessionalSocialFeed(after:string|null,
    afterId:string|null,limit=50):Promise<SocialFeedCandidate[]> {
  const result=await store('list_social_feed',{
    after:after??'',after_id:afterId??'',limit:Math.min(Math.max(limit,1),100),
  });
  return Array.isArray(result.data)?result.data:[];
}

export async function captureXInstantEvent(postId:string,source:'mac_browser'|'ios_share') {
  if (!/^\d{1,25}$/.test(postId))throw new Error('INVALID_INSTANT_EVENT_ID');
  const result=await store('capture_x_instant_event',{post_id:postId,source});
  return result.accepted===true;
}
export type VerifiedXInstantEvent={post_id:string;account_id:string;verified_at:string;source:string};
export async function listVerifiedXInstantEvents(afterAt:string|null,afterId:string|null,afterAccount:string|null):Promise<VerifiedXInstantEvent[]> {
  const result=await store('list_verified_x_instant_events',{after_at:afterAt,after_id:afterId,after_account:afterAccount});
  return Array.isArray(result.events)?result.events:[];
}

export async function readVerifiedXEventBookmarks(ids:string[]):Promise<SocialFeedCandidate[]> {
  if(ids.length>30||ids.some(id=>!/^\d{1,25}$/.test(id)))throw new Error('INVALID_EVENT_IDS');
  if(!ids.length)return [];
  const result=await store('get_verified_x_event_bookmarks',{post_ids:ids});
  return Array.isArray(result.data)?result.data:[];
}

export async function getSyncState(): Promise<SyncState> {
  const result = await store('get_state');
  return result.data ?? {
    id: 'owner',
    cursor: null,
    bootstrap_complete: false,
    last_started_at: null,
    last_completed_at: null,
    last_success_at: null,
    last_error: null,
    synced_count: 0,
  };
}

export async function saveSyncState(state: Partial<SyncState>) {
  await store('save_state', { state });
}

type NormalizedBookmark = {
  id: string;
  source_url: string;
  author: string;
  title: string;
  text: string;
  topics: string[];
  first_seen_at: string;
  published_at: string | null;
  observed_at: string;
  coverage: string;
  analysis_status: string;
  content_hash: string;
  links: unknown[];
  media?: unknown[];
  has_video?: boolean;
  video_analysis_status?: string;
};

export async function upsertBookmarks(items: NormalizedBookmark[]) {
  if (!items.length) return { changed: 0 };
  const result = await store('upsert_bookmarks', { items });
  return { changed: Number(result.changed) || 0 };
}

export type StoredVideoAnalysis = {
  status: string;
  duration_ms: number | null;
  summary_zh_hant: string | null;
  key_points: Array<{ timestamp: string; title: string; detail: string }> | null;
  visual_highlights: Array<{ timestamp: string; observation: string }> | null;
  spoken_highlights: Array<{ timestamp: string; quote_or_summary: string }> | null;
  why_useful: string | null;
  analysis_limitations: string | null;
};

export async function listStoredBookmarks(limit = 100) {
  const result = await store('list_bookmarks', { limit });
  return result.data ?? [];
}

export async function listStoredBookmarkPage(after: string | null = null, limit = 100, direction: 'asc' | 'desc' = 'asc'): Promise<BookmarkPage<BookmarkRecord>> {
  const pageSize=Number.isFinite(limit)?Math.min(500,Math.max(1,Math.floor(limit))):100;
  return validateBookmarkPage<BookmarkRecord>(await store('list_bookmark_page',{after_id:after,direction,limit:pageSize}),after,pageSize,direction);
}
export async function getStoredBookmark(id: string): Promise<BookmarkRecord | null> {
  if (!/^[a-zA-Z0-9_-]{1,160}$/.test(id)) throw new Error('BOOKMARK_ID_INVALID');
  const result = await store('get_bookmark', { id });
  if (result.data !== null && (!result.data || result.data.id !== id)) throw new Error('BOOKMARK_LOOKUP_INVALID');
  return result.data;
}
/** Atomic expected-value comparison at the store; never replace a stale annotation. */
export async function compareAndSetObsidianNote(ownerUserId:string,id:string,expected:string,notes:string):Promise<{updated:boolean}> {
  const result=await store('compare_and_set_obsidian_note',{owner_user_id:ownerUserId,id,expected,notes});
  return {updated:result.updated===true};
}

export async function listBookmarkInventory(options: { pageSize?: number; maxPages?: number } = {}) {
  const inventory = await collectBookmarkPages((after,limit)=>listStoredBookmarkPage(after,limit), options);
  try {
    const state = await getSyncState();
    const value = state.last_success_at;
    inventory.status.lastSuccessAt = value && Number.isFinite(Date.parse(value)) ? value : null;
    inventory.status.stale = !inventory.status.lastSuccessAt || Date.now() - Date.parse(inventory.status.lastSuccessAt) > 36 * 3600000;
  } catch { inventory.status.reason = 'SYNC_FRESHNESS_UNAVAILABLE'; }
  return inventory;
}

export type PendingAnalysisBookmark = {
  id: string;
  source_url: string;
  author: string;
  title?: string | null;
  text: string;
  raw_links: Array<{ url?: string; title?: string; description?: string }>;
  analysis_status: string;
  ai_summary?: string | null;
  ai_tags?: string[] | null;
  ai_related_projects?: string[] | null;
  ai_why_useful?: string | null;
};

export async function listPendingAnalysis(limit = 10): Promise<PendingAnalysisBookmark[]> {
  const result = await store('list_pending_analysis', { limit });
  return result.data ?? [];
}

export async function saveBookmarkAnalysis(
  id: string,
  analysis: {
    title: string;
    summary_zh_hant: string;
    tags: string[];
    related_projects: string[];
    why_useful: string;
    confidence: number;
    primary_category: string;
    primary_tag: string;
    category_path: string[];
    content_type: string;
    suggested_action: string;
    taxonomy_confidence: number;
  },
  model: string,
  version = 1,
) {
  await store('save_analysis', { id, analysis, model, version });
}

export async function markBookmarkAnalysisFailed(id: string, error: string) {
  await store('mark_analysis_failed', { id, error });
}

export type StoredFocusSignal = {
  label: string;
  kind: 'project' | 'topic';
  weight: number;
  source_breakdown?: Record<string, number>;
  evidence_count?: number;
  window_days?: number;
  updated_at?: string;
  expires_at?: string | null;
};

export async function listFocusSignals(): Promise<StoredFocusSignal[]> {
  const result = await store('list_focus_signals');
  return result.data ?? [];
}

export async function saveBookmarkTaxonomy(
  id: string,
  taxonomy: {
    primary_category: string;
    primary_tag: string;
    category_path: string[];
    content_type: string;
    suggested_action: string;
    taxonomy_confidence: number;
  },
  hasExistingSummary: boolean,
  analysisError?: string,
) {
  await store('save_taxonomy', {
    id,
    taxonomy,
    has_existing_summary: hasExistingSummary,
    analysis_error: analysisError ?? null,
  });
}


export type NotificationRules = {
  push_enabled: boolean;
  email_enabled: boolean;
  email_address?: string | null;
  daily_digest: boolean;
  weekly_review: boolean;
  high_relevance_only: boolean;
  resurfacing_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
};

export async function saveDailyIntelligence(
  pickDate: string,
  picks: Array<{ bookmark_id: string; score: number; reasons: Record<string, number> }>,
  brief: { payload: Record<string, unknown>; rendered_text: string },
) {
  await store('save_daily_intelligence', {
    pick_date: pickDate,
    picks,
    brief,
  });
}

export async function listDailyPicks(pickDate: string) {
  const result = await store('list_daily_picks', { pick_date: pickDate });
  return result.data ?? [];
}

export async function listLatestBrief(periodType: 'daily' | 'weekly') {
  const result = await store('list_latest_brief', { period_type: periodType });
  return result.data ?? null;
}

export async function saveBrief(
  periodType: 'daily' | 'weekly',
  periodStart: string,
  payload: Record<string, unknown>,
  renderedText: string,
) {
  await store('save_brief', {
    period_type: periodType,
    period_start: periodStart,
    payload,
    rendered_text: renderedText,
  });
}

export async function createNotification(notification: {
  type: string;
  title: string;
  body: string;
  href?: string | null;
  severity?: 'normal' | 'high';
  data?: Record<string, unknown>;
  dedupe_key?: string | null;
}) {
  const result = await store('create_notification', { notification });
  return { data: result.data, duplicate: !!result.duplicate };
}

export async function listNotifications(limit = 30) {
  const result = await store('list_notifications', { limit });
  return result.data ?? [];
}

export async function updateNotification(
  id: string,
  patch: {
    status?: 'unread' | 'read' | 'dismissed';
    delivered_push_at?: string;
    delivered_email_at?: string;
  },
) {
  await store('update_notification', { id, ...patch });
}

export async function getNotificationRules(): Promise<NotificationRules> {
  const result = await store('get_notification_rules');
  return result.data ?? {
    push_enabled: false,
    email_enabled: false,
    email_address: null,
    daily_digest: true,
    weekly_review: true,
    high_relevance_only: true,
    resurfacing_enabled: true,
    quiet_start: '23:00',
    quiet_end: '08:00',
  };
}

export async function saveNotificationRules(rules: NotificationRules) {
  await store('save_notification_rules', { rules });
}

export async function savePushSubscription(
  subscription: { endpoint: string; p256dh: string; auth: string },
  userAgent?: string,
) {
  await store('save_push_subscription', {
    subscription,
    user_agent: userAgent ?? null,
  });
}

export async function deletePushSubscription(endpoint: string) {
  await store('delete_push_subscription', { endpoint });
}

export async function listPushSubscriptions() {
  const result = await store('list_push_subscriptions');
  return result.data ?? [];
}

export async function markPushResult(
  endpoint: string,
  ok: boolean,
  disable = false,
) {
  await store('mark_push_result', { endpoint, ok, disable });
}

export async function createAction(item: {
  bookmark_id?: string | null;
  action_type: 'task' | 'project_note' | 'implementation' | 'prompt' | 'research_question' | 'send_to_agent';
  target_project?: string | null;
  notes?: string;
}) {
  const result = await store('create_action', { item });
  return result.data;
}

export async function listActions() {
  const result = await store('list_actions');
  return result.data ?? [];
}

export async function updateAction(id: string, status: 'open' | 'done' | 'archived') {
  await store('update_action', { id, status });
}

export async function watchSource(item: {
  source_type: 'x_author' | 'domain' | 'repo';
  source_key: string;
  label?: string;
  enabled?: boolean;
}) {
  await store('watch_source', { item });
}

export async function listWatchedSources() {
  const result = await store('list_watched_sources');
  return result.data ?? [];
}

export async function saveDecision(item: {
  bookmark_id?: string | null;
  subject: string;
  decision: string;
  reason?: string;
}) {
  const result = await store('save_decision', { item });
  return result.data;
}

export async function listDecisions() {
  const result = await store('list_decisions');
  return result.data ?? [];
}

export type PendingVideoBookmark = {
  id: string;
  source_url: string;
  author: string;
  title: string;
  text: string;
  media: Array<{
    media_key?: string;
    type?: string;
    preview_image_url?: string | null;
    duration_ms?: number | null;
  }>;
  video_analysis_status: string;
};

export async function listPendingVideoAnalysis(limit = 5): Promise<PendingVideoBookmark[]> {
  const result = await store('list_pending_video', { limit });
  return result.data ?? [];
}

export async function claimVideoAnalysis(id: string) {
  const result = await store('claim_video', { id });
  return !!result.claimed;
}

export async function saveVideoAnalysis(
  id: string,
  analysis: {
    summary: string;
    key_moments: Array<{
      timestamp: string;
      title: string;
      detail?: string;
    }>;
    transcript_excerpt?: string;
    duration_seconds?: number | null;
    source_hash?: string | null;
  },
  version = 1,
) {
  await store('save_video_analysis', { id, analysis, version });
}

export async function markVideoAnalysis(
  id: string,
  status: 'pending' | 'unavailable' | 'failed',
  error?: string,
) {
  await store('mark_video_analysis', { id, status, error: error ?? null });
}

export type VideoQueueStats = {
  paused: boolean;
  total: number;
  complete: number;
  pending: number;
  processing: number;
  unavailable: number;
  failed: number;
  urgent: number;
};

export async function getVideoQueueStats(): Promise<VideoQueueStats> {
  const result = await store('video_queue_stats');
  return result.data ?? {
    paused: false,
    total: 0,
    complete: 0,
    pending: 0,
    processing: 0,
    unavailable: 0,
    failed: 0,
    urgent: 0,
  };
}

export async function requestVideoAnalysis(id: string, priority = 100) {
  const result = await store('request_video', { id, priority });
  return !!result.requested;
}

export async function setVideoQueuePaused(paused: boolean) {
  const result = await store('set_video_pause', { paused });
  return !!result.ok;
}

export async function boostVideoQueue(count = 5) {
  const result = await store('boost_video_queue', { count });
  return Number(result.boosted) || 0;
}

export async function retryUnavailableVideos() {
  const result = await store('retry_unavailable_video');
  return Number(result.retried) || 0;
}

export async function getBookmarkVideoMedia(id: string):Promise<{
  id:string;has_video?:boolean;media?:unknown[];
  video_key_moments?:Array<{timestamp?:string;thumbnail_path?:unknown}>;
}|null> {
  return getStoredBookmark(id);
}

export async function signVideoThumbnail(id: string, path: string) {
  const result = await store('sign_video_thumbnail', { id, path });
  return typeof result.signed_url === 'string' ? result.signed_url : null;
}

// Fixed server-only runtime persistence operations; never exposed as model tools.
export async function agentRuntimeStore(action: 'agent_prepare' | 'agent_claim' | 'agent_get_run' | 'agent_finish' | 'agent_cancel' | 'agent_threads' | 'agent_history' | 'agent_reserve' | 'agent_settle', payload: Record<string, unknown>) {
  return store(action, payload);
}


export async function captureOwnerShare(hash:string,eventId:string,postId:string):Promise<string> {
  return (await store('capture_owner_share',{token_hash:hash,event_id:eventId,post_id:postId})).status;
}
type OwnerShareRow = {seq:string;event_id:string;post_id:string;grant_id:string;owner_user_id:string;received_at:string;item:{id:string;source_url:string;title:string;text:string;text_truncated:boolean;summary:string|null;external_urls:string[]}|null};
export async function listOwnerShares(hash:string,after:string):Promise<OwnerShareRow[]|null> {
  return (await store('list_owner_shares',{token_hash:hash,after})).rows;
}
export async function readOwnerContext(hash:string,after:string):Promise<(SocialFeedCandidate & {revision:string;text_truncated:boolean;raw_links: {url:string}[]})[]|null> {
  return (await store('read_owner_context',{token_hash:hash,after})).rows;
}
