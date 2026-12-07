import { handleCollectionState } from './collection-state.ts';
import { handleObsidianNote, type AnnotationDb } from './obsidian-note.ts';
import { handleLibraryRead } from './library-read.ts';
import { createClient } from "npm:@supabase/supabase-js@2";
import { countChanged, prepareBookmarkRows, prepareVideoAnalysisRows } from "./logic.ts";
import { validateVideoMoments } from "./video-moments.ts";
import { handleAgentXState } from "./agent-x-state.ts";
import { normalizeOwnerRequest } from "./owner-share-request.ts";

const EXPECTED_HASH = "9486c6d8902505032d9e731286ca29b5b22521eae2d911d80377a8688c48a851";

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

const VIDEO_THUMBNAIL_BUCKET = "bookmark-video-thumbnails";

type BookmarkIdRow = { id: string };
type ThumbnailBackfillRow = {
  video_key_moments?: Array<{ thumbnail_path?: string | null }> | null;
};
type VideoQueueStatRow = {
  video_analysis_status?: string | null;
  video_priority?: number | string | null;
};
type DailyPickInput = {
  bookmark_id: string;
  score: number;
  reasons?: Record<string, number>;
};
type VideoAnalysisPatch = {
  video_analysis_status: "complete";
  video_summary: string;
  video_key_moments: ReturnType<typeof validateVideoMoments>;
  video_transcript_excerpt: string | null;
  video_duration_seconds: number | null;
  video_source_hash: string | null;
  video_watch_version: number;
  video_analyzed_at: string;
  video_processing_at: null;
  video_priority: number;
  video_tags: unknown[];
  video_error: null;
  primary_category?: string;
  primary_tag?: string;
  taxonomy_confidence?: number;
  taxonomy_version?: number;
};
type NotificationUpdatePatch = {
  status?: "unread" | "read" | "dismissed";
  delivered_push_at?: string;
  delivered_email_at?: string;
};
type ActionUpdatePatch = { status: string; completed_at?: string };

function admin() {
  const url = Deno.env.get("SUPABASE_URL")!;
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  const key = keys.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new Error("secret-key-unavailable");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function ensureVideoThumbnailBucket(db: ReturnType<typeof admin>) {
  const { data, error } = await db.storage.getBucket(VIDEO_THUMBNAIL_BUCKET);
  if (data) return;
  if (error && !String(error.message || "").toLowerCase().includes("not found")) {
    throw error;
  }
  const { error: createError } = await db.storage.createBucket(VIDEO_THUMBNAIL_BUCKET, {
    public: false,
    allowedMimeTypes: ["image/jpeg"],
    fileSizeLimit: 1024 * 1024,
  });
  if (createError && !String(createError.message || "").toLowerCase().includes("already exists")) {
    throw createError;
  }
}

Deno.serve(async req => {
  try {
    const supplied = req.headers.get("x-bookmark-sync-secret") || "";
    if (!supplied || await sha256(supplied) !== EXPECTED_HASH) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    if (req.method !== "POST") {
      return Response.json({ error: "method-not-allowed" }, { status: 405 });
    }

    const body = await req.json();
    const db = admin();
    if (typeof body.action === 'string' && body.action.startsWith('collection_')) {
      const result = await handleCollectionState(db, body);
      if (result) return result;
    }
    if(body.action==="compare_and_set_obsidian_note") {
      const obsidianNote=await handleObsidianNote(db as unknown as AnnotationDb,body);
      if(obsidianNote)return obsidianNote;
    }
    if (typeof body.action === 'string' && body.action.startsWith('agent_')) {
      const agentResponse = await handleAgentXState(db, body);
      if (agentResponse) return agentResponse;
    }

    if (body.action === "get_connection") {
      const { data, error } = await db
        .from("bookmark_pilot_x_connection")
        .select("user_id,username,token_envelope")
        .eq("id", "owner")
        .maybeSingle();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "save_connection") {
      const { error } = await db
        .from("bookmark_pilot_x_connection")
        .upsert({
          id: "owner",
          user_id: body.user_id,
          username: body.username,
          token_envelope: body.token_envelope,
          updated_at: new Date().toISOString(),
        }, { onConflict: "id" });
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "get_state") {
      const { data, error } = await db
        .from("bookmark_pilot_sync_state")
        .select("*")
        .eq("id", "owner")
        .maybeSingle();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "save_state") {
      const { error } = await db
        .from("bookmark_pilot_sync_state")
        .upsert({ id: "owner", ...body.state }, { onConflict: "id" });
      if (error) throw error;
      return Response.json({ ok: true });
    }

    // X Multi-account v2: additional scoped actions. The original "owner"
    // paths above remain unchanged until rollout and rollback are verified.
    if (body.action === "capture_x_instant_event") {
      const id=typeof body.post_id==="string"?body.post_id:"";
      const source=body.source;
      if (!/^\d{1,25}$/.test(id) || !["mac_browser","ios_share"].includes(source))
        return Response.json({error:"invalid-instant-event"},{status:400});
      const {data,error}=await db.rpc("bookmark_pilot_capture_x_event",{
        p_post_id:id,p_source:source,
      });
      if(error)throw error;
      return Response.json({accepted:data===true,status:"observed_not_verified"});
    }
    if (body.action === "list_verified_x_instant_events") {
      const after=body.after_at;
      const afterId=body.after_id;
      const afterAccount=body.after_account;
      if (after!==null && (typeof after!=="string" || !Number.isFinite(Date.parse(after))))
        return Response.json({error:"invalid-event-cursor"},{status:400});
      if (afterId!==null && (typeof afterId!=="string" || !/^\d{1,25}$/.test(afterId)))
        return Response.json({error:"invalid-event-cursor"},{status:400});
      if (afterAccount!==null && (typeof afterAccount!=="string" || !/^\d{1,25}$/.test(afterAccount)))
        return Response.json({error:"invalid-event-cursor"},{status:400});
      const {data,error}=await db.rpc("bookmark_pilot_list_verified_x_events",{
        p_after:after,p_after_id:afterId,p_after_account:afterAccount,p_max:30,
      });
      if(error)throw error;
      return Response.json({events:data??[]});
    }

    if (body.action === "get_verified_x_event_bookmarks") {
      const ids=Array.isArray(body.post_ids)?body.post_ids:[];
      if(ids.length>30||ids.some((id:unknown)=>typeof id!=="string"||!/^\d{1,25}$/.test(id)))
        return Response.json({error:"invalid-event-ids"},{status:400});
      if(!ids.length)return Response.json({data:[]});
      const {data:events,error:eventError}=await db.from("bookmark_pilot_instant_events")
        .select("post_id,last_observed_at").in("post_id",ids);
      if(eventError)throw eventError;
      const {data:saves,error:saveError}=await db.from("bookmark_pilot_x_account_saves")
        .select("bookmark_id,last_seen_at").in("bookmark_id",ids);
      if(saveError)throw saveError;
      const verified=new Set((events||[]).filter(e=>(saves||[]).some(a=>a.bookmark_id===e.post_id&&
        Date.parse(a.last_seen_at)>=Date.parse(e.last_observed_at))).map(e=>e.post_id));
      if(!verified.size)return Response.json({data:[]});
      const {data,error}=await db.from("bookmark_pilot_bookmarks")
        .select("id,source_url,title,text,primary_category,ai_title,ai_summary,ai_tags,first_seen_at,last_seen_at")
        .in("id",Array.from(verified));
      if(error)throw error;
      return Response.json({data:data||[]});
    }

    if (body.action === "get_x_monitoring_control") {
      const { data,error }=await db.from("bookmark_pilot_x_monitoring_control")
        .select("enabled,owner_attested_console_spend_limit_usd,owner_attested_auto_recharge_off,owner_approved_at,min_interval_minutes,daily_request_cap,max_pages_per_account,updated_at")
        .eq("id","owner").maybeSingle();
      if(error)throw error;
      // Missing record is safe: X paid polling remains OFF.
      return Response.json({ data:data ?? {
        enabled:false,owner_attested_console_spend_limit_usd:null,
        owner_attested_auto_recharge_off:false,owner_approved_at:null,
        min_interval_minutes:5,daily_request_cap:576,max_pages_per_account:1,
        updated_at:null,
      } });
    }

    if (body.action === "set_x_monitoring_control") {
      const owner=typeof body.owner_user_id==="string"?body.owner_user_id:"";
      const enabled=body.enabled===true;
      const spendLimit=Number(body.spend_limit_usd);
      const minInterval=Number(body.interval_minutes);
      const dailyCap=Number(body.daily_request_cap);
      const unlimited=body.unlimited_spending===true;
      const noAutorecharge=body.auto_recharge_off_confirmed===true || unlimited;
      if (!/^[0-9]{1,25}$/.test(owner) ||
          !Number.isInteger(minInterval) || minInterval<5 || minInterval>1440 ||
          !Number.isInteger(dailyCap) || dailyCap<1 || dailyCap>600 ||
          (enabled && (!Number.isFinite(spendLimit) || spendLimit<(unlimited?0:1) ||
                       spendLimit>10 || !noAutorecharge))) {
        return Response.json({error:"monitoring_policy_invalid"},{status:400});
      }
      // Requires two distinct authorized account records before enabling.
      if(enabled) {
        const {count,error:countError}=await db.from("bookmark_pilot_x_accounts")
          .select("user_id",{count:"exact",head:true}).eq("enabled",true);
        if(countError)throw countError;
        if((count||0)!==2){
          return Response.json({error:"two_x_accounts_required"},{status:409});
        }
      }
      const {data,error}=await db.rpc("bookmark_pilot_update_x_monitoring_control",{
        p_owner_id:owner,p_enable:enabled,p_spend_limit_usd:spendLimit,
        p_auto_recharge_off:noAutorecharge,p_min_interval_minutes:minInterval,
        p_daily_request_cap:dailyCap,
      });
      if(error)throw error;
      if(data!==true) return Response.json({error:"owner_or_provider_guard_unverified"},{status:403});
      return Response.json({saved:true,paid_sync_enabled:enabled,
                            provider_limit:"owner_attested_only_not_independently_verified"});
    }

    if (body.action === "list_x_accounts") {
      const { data: accounts,error } = await db
        .from("bookmark_pilot_x_accounts")
        .select("user_id,username,enabled,updated_at,linked_at")
        .order("linked_at", { ascending: true });
      if (error) throw error;
      const { data: states,error:stateError } = await db
        .from("bookmark_pilot_x_account_sync")
        .select("user_id,bootstrap_complete,last_success_at,last_error,synced_count,next_eligible_at");
      if (stateError) throw stateError;
      return Response.json({ data: (accounts || []).map(account=>({
        ...account,
        sync: (states || []).find(row=>row.user_id===account.user_id) || null,
      })) });
    }

    if (body.action === "save_x_account") {
      const uid=typeof body.user_id==="string" ? body.user_id : "";
      const username=typeof body.username==="string" ? body.username : "";
      const envelope=typeof body.token_envelope==="string" ? body.token_envelope : "";
      if (!/^[0-9]{1,25}$/.test(uid) || username.length>100 || !username || envelope.length<32) {
        return Response.json({ error:"invalid-account" }, { status:400 });
      }
      const { data,error } = await db.rpc("bookmark_pilot_save_x_account",{
        p_user_id:uid,p_username:username,p_envelope:envelope,
      });
      if (error) throw error;
      if (data==="account_limit_reached") return Response.json({ error:"maximum-two-x-accounts" },{ status:409 });
      return Response.json({ saved:data==="saved" });
    }

    if (body.action === "get_x_account") {
      const uid=typeof body.user_id==="string" ? body.user_id : "";
      if (!/^[0-9]{1,25}$/.test(uid)) return Response.json({error:"invalid-account"},{status:400});
      const { data,error } = await db.from("bookmark_pilot_x_accounts")
        .select("user_id,username,token_envelope,enabled").eq("user_id",uid).maybeSingle();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "get_x_account_state") {
      const uid=typeof body.user_id==="string" ? body.user_id : "";
      if (!/^[0-9]{1,25}$/.test(uid)) return Response.json({error:"invalid-account"},{status:400});
      const { data,error } = await db.from("bookmark_pilot_x_account_sync")
        .select("*").eq("user_id",uid).maybeSingle();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "save_x_account_state") {
      const uid=typeof body.user_id==="string" ? body.user_id : "";
      const incoming=(body.state && typeof body.state==="object" && !Array.isArray(body.state))
        ? body.state as Record<string, unknown> : null;
      if (!/^[0-9]{1,25}$/.test(uid) || !incoming) {
        return Response.json({error:"invalid-account-state"},{status:400});
      }
      const permitted=["cursor","bootstrap_complete","last_started_at","last_completed_at",
        "last_success_at","last_error","synced_count","next_eligible_at"];
      const update:Record<string,unknown>={user_id:uid};
      for (const k of permitted) if (k in incoming) update[k]=incoming[k];
      const { error } = await db.from("bookmark_pilot_x_account_sync")
        .upsert(update,{onConflict:"user_id"});
      if (error) throw error;
      return Response.json({ ok:true });
    }

    if (body.action === "claim_x_account_sync") {
      const uid=typeof body.user_id==="string" ? body.user_id : "";
      const lease=typeof body.lease_token==="string" ? body.lease_token : "";
      if (!/^[0-9]{1,25}$/.test(uid) || !/^[0-9a-f-]{36}$/i.test(lease)) {
        return Response.json({error:"invalid-account-lease"},{status:400});
      }
      const {data,error}=await db.rpc("bookmark_pilot_claim_x_lease",{
        p_user_id:uid,p_lease_token:lease,p_seconds:180,
      });
      if (error) throw error;
      return Response.json({ acquired:data===true });
    }

    if (body.action === "release_x_account_sync") {
      const uid=typeof body.user_id==="string" ? body.user_id : "";
      const lease=typeof body.lease_token==="string" ? body.lease_token : "";
      if (!/^[0-9]{1,25}$/.test(uid) || !/^[0-9a-f-]{36}$/i.test(lease)) {
        return Response.json({error:"invalid-account-lease"},{status:400});
      }
      const {data,error}=await db.rpc("bookmark_pilot_release_x_lease",{
        p_user_id:uid,p_lease_token:lease,
      });
      if (error) throw error;
      return Response.json({released:data===true});
    }

    if (body.action === "take_x_request_budget") {
      const limit=Number(body.daily_limit);
      if (!Number.isInteger(limit) || limit<1 || limit>600) {
        return Response.json({error:"invalid-request-budget"},{status:400});
      }
      const {data,error}=await db.rpc("bookmark_pilot_take_x_request_budget",{
        p_daily_cap:limit,
      });
      if (error) throw error;
      return Response.json({allowed:data===true});
    }

    if (body.action === "record_x_account_saves") {
      const uid=typeof body.user_id==="string" ? body.user_id : "";
      const ids=Array.isArray(body.bookmark_ids)?body.bookmark_ids:[];
      if (!/^[0-9]{1,25}$/.test(uid) || ids.length>100
          || ids.some((id: unknown)=>typeof id!=="string" || !/^[0-9]{1,25}$/.test(id))) {
        return Response.json({error:"invalid-account-saves"},{status:400});
      }
      const {data,error}=await db.rpc("bookmark_pilot_record_x_account_saves",{
        p_user_id:uid,p_ids:ids,
      });
      if (error) throw error;
      return Response.json({recorded:Number(data)||0});
    }

    if (body.action === "issue_social_bridge_token") {
      const owner=typeof body.owner_user_id==="string"?body.owner_user_id:"";
      const hash=typeof body.token_hash==="string"?body.token_hash:"";
      const scope=body.scope;
      if (!["read","read_wake","share_execute","context_read"].includes(scope)) return Response.json({error:"invalid-scope"},{status:400});
      if (!/^[0-9]{1,25}$/.test(owner)||!/^[a-f0-9]{64}$/.test(hash)) {
        return Response.json({error:"invalid-bridge-token"},{status:400});
      }
      const {data,error}=await db.rpc("bookmark_pilot_issue_social_token",{
        p_owner_id:owner,p_hash:hash,p_scope:scope,
      });
      if(error)throw error;
      return Response.json({issued:data===true});
    }

    if (body.action === "revoke_all_social_bridge_tokens") {
      const owner=typeof body.owner_user_id==="string"?body.owner_user_id:"";
      if (!/^[0-9]{1,25}$/.test(owner)) {
        return Response.json({error:"invalid-owner"},{status:400});
      }
      const {data,error}=await db.rpc("bookmark_pilot_revoke_all_social_tokens",{
        p_owner_id:owner,
      });
      if(error)throw error;
      return Response.json({revoked:Number(data)||0});
    }

    if (body.action === "verify_social_bridge_token") {
      const hash=typeof body.token_hash==="string"?body.token_hash:"";
      if (!/^[a-f0-9]{64}$/.test(hash)) return Response.json({scope:null});
      const {data,error}=await db.rpc("bookmark_pilot_verify_social_token",{p_hash:hash});
      if(error)throw error;
      return Response.json({scope:data??null});
    }

    if (body.action === "capture_owner_share" || body.action === "capture_owner_share_with_request" || body.action === "list_owner_shares" || body.action === "read_owner_context") {
      const hash = body.token_hash;
      if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) return Response.json({error:"invalid-token"},{status:400});
      if (body.action === "capture_owner_share" || body.action === "capture_owner_share_with_request") {
        let ownerRequest: string|null;
        try { ownerRequest=normalizeOwnerRequest(body.owner_request); }
        catch { return Response.json({error:"invalid-owner-request"},{status:400}); }
        if (body.action === "capture_owner_share" && ownerRequest!==null ||
            body.action === "capture_owner_share_with_request" && ownerRequest===null)
          return Response.json({error:"owner-request-action-mismatch"},{status:400});
        const {data,error} = await db.rpc("bookmark_pilot_capture_share",{
          p_hash:hash,p_event:body.event_id,p_post:body.post_id,...(ownerRequest===null?{}:{p_owner_request:ownerRequest}),
        });
        if (error) throw error;
        return Response.json({status:data,owner_request:ownerRequest});
      }
      const {data,error} = body.action === "list_owner_shares"
        ? await db.rpc("bookmark_pilot_list_shares",{p_hash:hash,p_after:body.after})
        : await db.rpc("bookmark_pilot_read_context",{p_hash:hash,p_after:body.after});
      if (error) throw error;
      return Response.json({rows:data});
    }

    if (body.action === "list_social_feed") {
      const after=typeof body.after==="string"?body.after:"";
      const afterId=typeof body.after_id==="string"?body.after_id:"";
      const date=after&&Number.isFinite(Date.parse(after))?new Date(after).toISOString():null;
      if (after && !date || afterId && !/^[0-9]{1,25}$/.test(afterId)) {
        return Response.json({error:"invalid-feed-cursor"},{status:400});
      }
      const limit=Math.min(100,Math.max(1,Number(body.limit)||50));
      let query=db.from("bookmark_pilot_bookmarks")
        .select("id,source_url,title,text,primary_category,ai_title,ai_summary,ai_tags,ai_related_projects,topics,projects,first_seen_at,last_seen_at,analyzed_at")
        .in("primary_category",["Design","Technology","Automation & Systems","Research & Knowledge","Business & Product"])
        .order("last_seen_at",{ascending:true}).order("id",{ascending:true}).limit(limit);
      if(date)query=query.gte("last_seen_at",date);
      const {data,error}=await query;
      if(error)throw error;
      return Response.json({data:(data||[]).filter(row=>{
        if(!date)return true;
        const seen=new Date(row.last_seen_at).toISOString();
        return seen>date || (seen===date && row.id>afterId);
      })});
    }

    if (body.action === "upsert_bookmarks") {
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return Response.json({ changed: 0 });

      const ids = items.map((item: BookmarkIdRow) => item.id);
      const { data: existing, error: readError } = await db
        .from("bookmark_pilot_bookmarks")
        .select("*")
        .in("id", ids);
      if (readError) throw readError;

      const rows = prepareBookmarkRows(items, existing || []);
      const changed = countChanged(items, existing || []);
      const { error } = await db
        .from("bookmark_pilot_bookmarks")
        .upsert(rows.map(({notes: _notes,...sourceOnly})=>sourceOnly), { onConflict: "id", defaultToNull:false });
      if (error) throw error;

      try {
        const { data: existingVideo, error: videoReadError } = await db
          .from("bookmark_pilot_video_analysis")
          .select("*")
          .in("bookmark_id", ids);
        if (videoReadError) throw videoReadError;

        const { inserts, conditionalUpdates } = prepareVideoAnalysisRows(items, existingVideo || []);

        if (inserts.length) {
          // ON CONFLICT (bookmark_id) DO NOTHING: if a concurrent sync or a worker
          // already created this row, leave it untouched instead of overwriting it.
          const { error: insertError } = await db
            .from("bookmark_pilot_video_analysis")
            .upsert(inserts, { onConflict: "bookmark_id", ignoreDuplicates: true });
          if (insertError) throw insertError;
        }

        for (const update of conditionalUpdates) {
          // Only requeue if the stored hash still matches what this sync observed;
          // if another sync already advanced it, this is a no-op.
          const { error: updateError } = await db
            .from("bookmark_pilot_video_analysis")
            .update(update.fields)
            .eq("bookmark_id", update.bookmark_id)
            .eq("video_content_hash", update.expectedHash);
          if (updateError) throw updateError;
        }
      } catch (videoError) {
        console.error("video-analysis-persist-failed", videoError);
      }

      return Response.json({ changed });
    }

    if (body.action === "list_pending_analysis") {
      const limit = Math.max(1, Math.min(50, Number(body.limit) || 10));
      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .select("id,source_url,author,title,text,raw_links,analysis_status,ai_summary,ai_tags,ai_related_projects,ai_why_useful")
        .eq("analysis_status", "pending")
        .order("first_seen_at", { ascending: true })
        .limit(limit);
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "save_analysis") {
      const { error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({
          ai_title: body.analysis.title,
          ai_summary: body.analysis.summary_zh_hant,
          ai_tags: Array.isArray(body.analysis.tags) ? body.analysis.tags : [],
          ai_related_projects: Array.isArray(body.analysis.related_projects)
            ? body.analysis.related_projects
            : [],
          ai_why_useful: body.analysis.why_useful,
          ai_confidence: body.analysis.confidence,
          analysis_model: body.model,
          analysis_version: Number(body.version) || 2,
          analyzed_at: new Date().toISOString(),
          primary_category: body.analysis.primary_category,
          primary_tag: body.analysis.primary_tag,
          category_path: Array.isArray(body.analysis.category_path)
            ? body.analysis.category_path
            : [],
          content_type: body.analysis.content_type,
          suggested_action: body.analysis.suggested_action,
          taxonomy_confidence: body.analysis.taxonomy_confidence,
          taxonomy_version: 2,
          analysis_status: "complete",
          analysis_error: null,
        })
        .eq("id", body.id);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "save_taxonomy") {
      const { error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({
          primary_category: body.taxonomy.primary_category,
          primary_tag: body.taxonomy.primary_tag,
          category_path: Array.isArray(body.taxonomy.category_path)
            ? body.taxonomy.category_path
            : [],
          content_type: body.taxonomy.content_type,
          suggested_action: body.taxonomy.suggested_action,
          taxonomy_confidence: body.taxonomy.taxonomy_confidence,
          taxonomy_version: 2,
          analysis_status: body.has_existing_summary ? "complete" : "taxonomy_only",
          analysis_error: body.analysis_error ? String(body.analysis_error).slice(0, 500) : null,
        })
        .eq("id", body.id);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "mark_analysis_failed") {
      const { error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({
          analysis_status: "failed",
          analysis_error: String(body.error || "analysis-failed").slice(0, 500),
        })
        .eq("id", body.id);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "get_bookmark_video") {
      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .select("id,has_video,media")
        .eq("id", body.id)
        .maybeSingle();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "upload_video_thumbnail") {
      const id = String(body.id || "");
      const index = Number(body.index);
      const encoded = String(body.image_base64 || "");
      if (!/^[0-9]+$/.test(id) || !Number.isInteger(index) || index < 0 || index > 20 || !encoded) {
        return Response.json({ error: "invalid-thumbnail-upload" }, { status: 400 });
      }

      await ensureVideoThumbnailBucket(db);
      const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
      if (!bytes.length || bytes.length > 1024 * 1024) {
        return Response.json({ error: "thumbnail-size-invalid" }, { status: 400 });
      }

      const path = `${id}/moments/${String(index).padStart(2, "0")}.jpg`;
      const { error } = await db.storage
        .from(VIDEO_THUMBNAIL_BUCKET)
        .upload(path, bytes, {
          contentType: "image/jpeg",
          cacheControl: "31536000",
          upsert: true,
        });
      if (error) throw error;
      return Response.json({ ok: true, path });
    }

    if (body.action === "sign_video_thumbnail") {
      const id = String(body.id || "");
      const path = String(body.path || "");
      if (!/^[0-9]+$/.test(id) || !path.startsWith(id + "/moments/")) {
        return Response.json({ error: "invalid-thumbnail-path" }, { status: 400 });
      }
      await ensureVideoThumbnailBucket(db);
      const { data, error } = await db.storage
        .from(VIDEO_THUMBNAIL_BUCKET)
        .createSignedUrl(path, 3600);
      if (error) throw error;
      return Response.json({ signed_url: data?.signedUrl || null });
    }

    if (body.action === "list_thumbnail_backfill") {
      const limit = Math.max(1, Math.min(20, Number(body.limit) || 5));
      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .select("id,source_url,media,video_key_moments")
        .eq("has_video", true)
        .eq("video_analysis_status", "complete")
        .order("video_analyzed_at", { ascending: true });
      if (error) throw error;
      const rows = (data || []).filter((row: ThumbnailBackfillRow) => {
        const moments = Array.isArray(row.video_key_moments) ? row.video_key_moments : [];
        return moments.length > 0 && moments.some(moment => !moment?.thumbnail_path);
      }).slice(0, limit);
      return Response.json({ data: rows });
    }

    if (body.action === "save_video_moments") {
      const moments = validateVideoMoments(body.moments);
      const { error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({ video_key_moments: moments })
        .eq("id", body.id);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "list_pending_video") {
      const limit = Math.max(1, Math.min(50, Number(body.limit) || 20));
      const { data: control, error: controlError } = await db
        .from("bookmark_pilot_video_control")
        .select("paused")
        .eq("id", "owner")
        .maybeSingle();
      if (controlError) throw controlError;
      if (control?.paused) return Response.json({ data: [], paused: true });

      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .select("id,source_url,author,title,text,media,video_analysis_status,video_priority,video_requested_at,first_seen_at,primary_tag,primary_category,ai_related_projects,ai_tags,taxonomy_confidence")
        .eq("has_video", true)
        .eq("video_analysis_status", "pending")
        .order("video_priority", { ascending: false })
        .order("video_requested_at", { ascending: false, nullsFirst: false })
        .order("first_seen_at", { ascending: true })
        .limit(limit);
      if (error) throw error;
      return Response.json({ data, paused: false });
    }

    if (body.action === "video_queue_stats") {
      const [{ data: control, error: controlError }, { data, error }] = await Promise.all([
        db.from("bookmark_pilot_video_control").select("paused").eq("id", "owner").maybeSingle(),
        db.from("bookmark_pilot_bookmarks").select("video_analysis_status,has_video,video_priority").eq("has_video", true),
      ]);
      if (controlError) throw controlError;
      if (error) throw error;
      const rows = data || [];
      const count = (status: string) => rows.filter((row: VideoQueueStatRow) => row.video_analysis_status === status).length;
      return Response.json({
        data: {
          paused: !!control?.paused,
          total: rows.length,
          complete: count("complete"),
          pending: count("pending"),
          processing: count("processing"),
          unavailable: count("unavailable"),
          failed: count("failed"),
          urgent: rows.filter((row: VideoQueueStatRow) => row.video_analysis_status === "pending" && Number(row.video_priority || 0) >= 100).length,
        },
      });
    }

    if (body.action === "request_video") {
      const priority = Math.max(0, Math.min(1000, Number(body.priority) || 100));
      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({
          video_analysis_status: "pending",
          video_priority: priority,
          video_requested_at: new Date().toISOString(),
          video_error: null,
        })
        .eq("id", body.id)
        .eq("has_video", true)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (data) {
        const { error: unpauseError } = await db
          .from("bookmark_pilot_video_control")
          .upsert({ id: "owner", paused: false, updated_at: new Date().toISOString() }, { onConflict: "id" });
        if (unpauseError) throw unpauseError;
      }
      return Response.json({ requested: !!data });
    }

    if (body.action === "set_video_pause") {
      const { error } = await db
        .from("bookmark_pilot_video_control")
        .upsert({ id: "owner", paused: !!body.paused, updated_at: new Date().toISOString() }, { onConflict: "id" });
      if (error) throw error;
      return Response.json({ ok: true, paused: !!body.paused });
    }

    if (body.action === "boost_video_queue") {
      const count = Math.max(1, Math.min(20, Number(body.count) || 5));
      const { data: candidates, error: readError } = await db
        .from("bookmark_pilot_bookmarks")
        .select("id")
        .eq("has_video", true)
        .eq("video_analysis_status", "pending")
        .order("video_priority", { ascending: false })
        .order("first_seen_at", { ascending: true })
        .limit(count);
      if (readError) throw readError;
      const ids = (candidates || []).map((row: BookmarkIdRow) => row.id);
      if (ids.length) {
        const { error } = await db
          .from("bookmark_pilot_bookmarks")
          .update({ video_priority: 80, video_requested_at: new Date().toISOString() })
          .in("id", ids);
        if (error) throw error;
      }
      await db.from("bookmark_pilot_video_control")
        .upsert({ id: "owner", paused: false, updated_at: new Date().toISOString() }, { onConflict: "id" });
      return Response.json({ boosted: ids.length });
    }

    if (body.action === "retry_unavailable_video") {
      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({
          video_analysis_status: "pending",
          video_priority: 25,
          video_requested_at: new Date().toISOString(),
          video_error: null,
        })
        .eq("has_video", true)
        .in("video_analysis_status", ["unavailable", "failed"])
        .select("id");
      if (error) throw error;
      return Response.json({ retried: data?.length || 0 });
    }

    if (body.action === "claim_video") {
      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({
          video_analysis_status: "processing",
          video_processing_at: new Date().toISOString(),
          video_error: null,
        })
        .eq("id", body.id)
        .in("video_analysis_status", ["pending", "failed"])
        .select("id")
        .maybeSingle();
      if (error) throw error;
      return Response.json({ claimed: !!data });
    }

    if (body.action === "save_video_analysis") {
      const analysis = body.analysis || {};
      const { data: current, error: readError } = await db
        .from("bookmark_pilot_bookmarks")
        .select("manual_classification,taxonomy_confidence")
        .eq("id", body.id)
        .maybeSingle();
      if (readError) throw readError;

      const patch: VideoAnalysisPatch = {
        video_analysis_status: "complete",
        video_summary: String(analysis.summary || "").slice(0, 8000),
        video_key_moments: validateVideoMoments(analysis.key_moments, Number(body.version) || 1, analysis.duration_seconds),
        video_transcript_excerpt: analysis.transcript_excerpt
          ? String(analysis.transcript_excerpt).slice(0, 12000)
          : null,
        video_duration_seconds: Number.isFinite(Number(analysis.duration_seconds))
          ? Math.max(0, Math.round(Number(analysis.duration_seconds)))
          : null,
        video_source_hash: analysis.source_hash ? String(analysis.source_hash).slice(0, 128) : null,
        video_watch_version: Number(body.version) || 1,
        video_analyzed_at: new Date().toISOString(),
        video_processing_at: null,
        video_priority: 0,
        video_tags: Array.isArray(analysis.video_tags) ? analysis.video_tags.slice(0, 12) : [],
        video_error: null,
      };

      const nextConfidence = Number(analysis.taxonomy_confidence);
      const currentConfidence = Number(current?.taxonomy_confidence || 0);
      if (
        !current?.manual_classification
        && analysis.primary_category
        && analysis.primary_tag
        && Number.isFinite(nextConfidence)
        && nextConfidence >= Math.max(.6, currentConfidence)
      ) {
        patch.primary_category = String(analysis.primary_category).slice(0, 80);
        patch.primary_tag = String(analysis.primary_tag).slice(0, 80);
        patch.taxonomy_confidence = Math.min(1, Math.max(0, nextConfidence));
        patch.taxonomy_version = Math.max(2, Number(body.version) || 1);
      }

      const { error } = await db
        .from("bookmark_pilot_bookmarks")
        .update(patch)
        .eq("id", body.id);
      if (error) throw error;
      return Response.json({ ok: true, taxonomy_updated: !!patch.primary_tag });
    }

    if (body.action === "mark_video_analysis") {
      const allowed = new Set(["pending", "unavailable", "failed"]);
      const status = allowed.has(body.status) ? body.status : "failed";
      const { error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({
          video_analysis_status: status,
          video_processing_at: null,
          video_error: body.error ? String(body.error).slice(0, 1000) : null,
        })
        .eq("id", body.id);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "requeue_stale_video") {
      const staleBefore = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .update({
          video_analysis_status: "pending",
          video_processing_at: null,
          video_error: "stale-processing-lease-requeued",
        })
        .eq("video_analysis_status", "processing")
        .lt("video_processing_at", staleBefore)
        .select("id");
      if (error) throw error;
      return Response.json({ requeued: data?.length || 0 });
    }

    if (body.action === "list_focus_signals") {
      const { data, error } = await db
        .from("bookmark_pilot_focus_signals")
        .select("label,kind,weight,source_breakdown,evidence_count,window_days,updated_at,expires_at")
        .order("weight", { ascending: false });
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "save_focus_signals") {
      const signals = Array.isArray(body.signals) ? body.signals : [];
      const { error: clearError } = await db
        .from("bookmark_pilot_focus_signals")
        .delete()
        .neq("label", "__never__");
      if (clearError) throw clearError;
      if (signals.length) {
        const { error } = await db
          .from("bookmark_pilot_focus_signals")
          .upsert(signals, { onConflict: "label" });
        if (error) throw error;
      }
      return Response.json({ ok: true, count: signals.length });
    }

    if (body.action === "save_daily_intelligence") {
      const pickDate = String(body.pick_date || "");
      const picks = Array.isArray(body.picks) ? body.picks : [];
      const brief = body.brief || null;

      if (picks.length) {
        const { error: deleteError } = await db
          .from("bookmark_pilot_daily_picks")
          .delete()
          .eq("pick_date", pickDate);
        if (deleteError) throw deleteError;

        const { error: picksError } = await db
          .from("bookmark_pilot_daily_picks")
          .insert(picks.map((pick: DailyPickInput, index: number) => ({
            pick_date: pickDate,
            rank: index + 1,
            bookmark_id: pick.bookmark_id,
            score: pick.score,
            reasons: pick.reasons || {},
          })));
        if (picksError) throw picksError;
      }

      if (brief) {
        const { error: briefError } = await db
          .from("bookmark_pilot_briefs")
          .upsert({
            period_type: "daily",
            period_start: pickDate,
            payload: brief.payload || {},
            rendered_text: brief.rendered_text || "",
          }, { onConflict: "period_type,period_start" });
        if (briefError) throw briefError;
      }

      return Response.json({ ok: true, picks: picks.length });
    }

    if (body.action === "list_daily_picks") {
      const pickDate = String(body.pick_date || "");
      const { data, error } = await db
        .from("bookmark_pilot_daily_picks")
        .select("rank,score,reasons,bookmark_id,bookmark_pilot_bookmarks(*)")
        .eq("pick_date", pickDate)
        .order("rank", { ascending: true });
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "list_latest_brief") {
      const periodType = body.period_type === "weekly" ? "weekly" : "daily";
      const { data, error } = await db
        .from("bookmark_pilot_briefs")
        .select("*")
        .eq("period_type", periodType)
        .order("period_start", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "save_brief") {
      const { error } = await db
        .from("bookmark_pilot_briefs")
        .upsert({
          period_type: body.period_type,
          period_start: body.period_start,
          payload: body.payload || {},
          rendered_text: body.rendered_text || "",
        }, { onConflict: "period_type,period_start" });
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "create_notification") {
      const dedupeKey = body.notification.dedupe_key || null;
      if (dedupeKey) {
        const { data: existing, error: existingError } = await db
          .from("bookmark_pilot_notifications")
          .select("*")
          .eq("dedupe_key", dedupeKey)
          .maybeSingle();
        if (existingError) throw existingError;
        if (existing) return Response.json({ data: existing, duplicate: true });
      }
      const { data, error } = await db
        .from("bookmark_pilot_notifications")
        .insert({
          type: body.notification.type,
          title: body.notification.title,
          body: body.notification.body,
          href: body.notification.href || null,
          severity: body.notification.severity || "normal",
          data: body.notification.data || {},
          dedupe_key: dedupeKey,
        })
        .select("*")
        .single();
      if (error) throw error;
      return Response.json({ data, duplicate: false });
    }

    if (body.action === "list_notifications") {
      const limit = Math.max(1, Math.min(100, Number(body.limit) || 30));
      const { data, error } = await db
        .from("bookmark_pilot_notifications")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "update_notification") {
      const patch: NotificationUpdatePatch = {};
      if (["unread", "read", "dismissed"].includes(body.status)) patch.status = body.status;
      if (body.delivered_push_at) patch.delivered_push_at = body.delivered_push_at;
      if (body.delivered_email_at) patch.delivered_email_at = body.delivered_email_at;
      const { error } = await db
        .from("bookmark_pilot_notifications")
        .update(patch)
        .eq("id", body.id);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "get_notification_rules") {
      const { data, error } = await db
        .from("bookmark_pilot_notification_rules")
        .select("*")
        .eq("id", "owner")
        .maybeSingle();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "save_notification_rules") {
      const rules = body.rules || {};
      const { error } = await db
        .from("bookmark_pilot_notification_rules")
        .upsert({
          id: "owner",
          push_enabled: !!rules.push_enabled,
          email_enabled: !!rules.email_enabled,
          email_address: rules.email_address || null,
          daily_digest: rules.daily_digest !== false,
          weekly_review: rules.weekly_review !== false,
          high_relevance_only: rules.high_relevance_only !== false,
          resurfacing_enabled: rules.resurfacing_enabled !== false,
          quiet_start: rules.quiet_start || "23:00",
          quiet_end: rules.quiet_end || "08:00",
          updated_at: new Date().toISOString(),
        }, { onConflict: "id" });
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "save_push_subscription") {
      const subscription = body.subscription || {};
      const { error } = await db
        .from("bookmark_pilot_push_subscriptions")
        .upsert({
          endpoint: subscription.endpoint,
          p256dh: subscription.p256dh,
          auth: subscription.auth,
          user_agent: body.user_agent || null,
          disabled_at: null,
        }, { onConflict: "endpoint" });
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "delete_push_subscription") {
      const { error } = await db
        .from("bookmark_pilot_push_subscriptions")
        .delete()
        .eq("endpoint", body.endpoint);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "list_push_subscriptions") {
      const { data, error } = await db
        .from("bookmark_pilot_push_subscriptions")
        .select("*")
        .is("disabled_at", null);
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "mark_push_result") {
      const patch = body.ok
        ? { last_success_at: new Date().toISOString(), disabled_at: null }
        : { disabled_at: body.disable ? new Date().toISOString() : null };
      const { error } = await db
        .from("bookmark_pilot_push_subscriptions")
        .update(patch)
        .eq("endpoint", body.endpoint);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "create_action") {
      const action = body.item || {};
      const { data, error } = await db
        .from("bookmark_pilot_actions")
        .insert({
          bookmark_id: action.bookmark_id || null,
          action_type: action.action_type,
          target_project: action.target_project || null,
          notes: action.notes || "",
        })
        .select("*")
        .single();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "list_actions") {
      const { data, error } = await db
        .from("bookmark_pilot_actions")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "update_action") {
      const patch: ActionUpdatePatch = { status: body.status };
      if (body.status === "done") patch.completed_at = new Date().toISOString();
      const { error } = await db
        .from("bookmark_pilot_actions")
        .update(patch)
        .eq("id", body.id);
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "watch_source") {
      const item = body.item || {};
      const { error } = await db
        .from("bookmark_pilot_watched_sources")
        .upsert({
          source_type: item.source_type,
          source_key: item.source_key,
          label: item.label || item.source_key,
          enabled: item.enabled !== false,
        }, { onConflict: "source_type,source_key" });
      if (error) throw error;
      return Response.json({ ok: true });
    }

    if (body.action === "list_watched_sources") {
      const { data, error } = await db
        .from("bookmark_pilot_watched_sources")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "save_decision") {
      const item = body.item || {};
      const { data, error } = await db
        .from("bookmark_pilot_decisions")
        .insert({
          bookmark_id: item.bookmark_id || null,
          subject: item.subject,
          decision: item.decision,
          reason: item.reason || "",
        })
        .select("*")
        .single();
      if (error) throw error;
      return Response.json({ data });
    }

    if (body.action === "list_decisions") {
      const { data, error } = await db
        .from("bookmark_pilot_decisions")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return Response.json({ data });
    }

    const libraryRead=await handleLibraryRead(db,body);
    if(libraryRead)return libraryRead;

    if (body.action === "list_bookmarks") {
      const limit = Math.max(1, Math.min(1000, Number(body.limit) || 100));
      const { data, error } = await db
        .from("bookmark_pilot_bookmarks")
        .select("*")
        .order("first_seen_at", { ascending: false })
        .limit(limit);
      if (error) throw error;

      const bookmarks = data || [];
      const ids = bookmarks.map(row => row.id);
      const videoByBookmarkId = new Map<string, unknown>();
      if (ids.length) {
        const { data: videoRows, error: videoError } = await db
          .from("bookmark_pilot_video_analysis")
          .select(
            "bookmark_id,status,duration_ms,summary_zh_hant,key_points,visual_highlights,spoken_highlights,why_useful,analysis_limitations",
          )
          .in("bookmark_id", ids);
        if (videoError) throw videoError;
        for (const row of videoRows || []) {
          videoByBookmarkId.set(row.bookmark_id, row);
        }
      }

      const merged = bookmarks.map(row => ({
        ...row,
        video_analysis: videoByBookmarkId.get(row.id) ?? null,
      }));
      return Response.json({ data: merged });
    }

    return Response.json({ error: "unknown-action" }, { status: 400 });
  } catch (error) {
    console.error(error);
    return Response.json({ error: "store-failed" }, { status: 500 });
  }
});
