import { createHash,randomBytes } from 'node:crypto';
import type { SocialFeedCandidate } from './store';

/** Never expose user OAuth credentials or irrelevant private Saves through the feed. */
const allowed=new Set([
  'Design','Technology','Automation & Systems',
  'Research & Knowledge','Business & Product',
]);
const adult=/\b(?:porn(?:ographic|ography)?|nsfw|xxx|hentai|erotic|onlyfans|adult\s+(?:content|video|site)|nude|nudity|naked|fetish|bdsm|sex(?:ual)?\s*(?:video|content|scene))\b|色情|成人影片|成人视频|情色|裸露|露點/i;
const ui=/\b(?:figma|ui|ux|user interface|user experience|design system|wireframe|typography|accessibility|interaction design|motion design)\b|介面設計|界面设计|交互设计/i;
const agents=/\b(?:agent(?:s|ic)?|mcp|skill(?:s)?|harness(?:ing)?|orchestrat(?:ion|e)|codex|claude code|model routing|tool calling)\b/i;
const engineering=/\b(?:github|open.?source|repository|automation|api|typescript|swift|python|react|benchmark|workflow|security review|webhook)\b|開源|开源|自動化|自动化/i;

export type SafeFeedItem={
  id:string;source_url:string;title:string;summary:string;
  primary_category:string;tags:string[];route:'design'|'skills'|'engineering';
  first_seen_at:string;last_seen_at:string;
};

export function filterProfessionalFeed(input:SocialFeedCandidate):SafeFeedItem|null {
  if(!input||(input.primary_category && !allowed.has(input.primary_category)))return null;
  if(!/^\d{1,25}$/.test(input.id))return null;
  if(!/^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(?:[^/\s]+\/status\/\d+|i\/status\/\d+)/i.test(input.source_url))
    return null;
  const tags=(Array.isArray(input.ai_tags)?input.ai_tags:[])
    .filter((v):v is string=>typeof v==='string').slice(0,10);
  const joined=[input.title,input.ai_title,input.ai_summary,input.text,...tags]
    .filter((x):x is string=>typeof x==='string').join(' ').slice(0,5500);
  if(joined.trim().length<20||adult.test(joined))return null;
  const route=ui.test(joined)?'design':agents.test(joined)?'skills':
    engineering.test(joined)?'engineering':null;
  if(!route)return null;
  // Verified X saves may arrive before asynchronous AI categorization.
  // Keyword evidence is mandatory; unknown categories never admit arbitrary text.
  return {
    id:input.id,source_url:input.source_url,
    title:String(input.ai_title||input.title||'').slice(0,220),
    summary:String(input.ai_summary||input.text||'').slice(0,950),
    primary_category:input.primary_category,
    tags,route,first_seen_at:input.first_seen_at,last_seen_at:input.last_seen_at,
  };
}

export function opaqueFeedSecret() {
  return randomBytes(48).toString('base64url');
}

export function feedSecretHash(secret:string) {
  return createHash('sha256').update(secret,'utf8').digest('hex');
}

export function parseFeedCursor(raw:string|null) {
  if(!raw)return {after:null,afterId:null};
  if(raw.length>200)return null;
  try {
    const decoded=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));
    const date=decoded?.after;
    const id=decoded?.afterId;
    if(typeof date!=='string'||!Number.isFinite(Date.parse(date))||
       typeof id!=='string'||!/^\d{1,25}$/.test(id))return null;
    return {after:new Date(date).toISOString(),afterId:id};
  }catch{return null;}
}

export function encodeFeedCursor(item:SocialFeedCandidate) {
  const date=new Date(item.last_seen_at);
  if(!Number.isFinite(date.valueOf())||!/^\d{1,25}$/.test(item.id))
    throw new Error('INVALID_FEED_CURSOR_SOURCE');
  return Buffer.from(JSON.stringify({after:date.toISOString(),afterId:item.id})).toString('base64url');
}
