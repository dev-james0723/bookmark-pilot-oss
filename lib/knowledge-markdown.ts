import { createHash } from 'node:crypto';
import { safeUrl } from './security.ts';
import type { BookmarkRecord } from './agent-x/contracts';
import type { LibraryStatus } from './library-inventory';
import { bookmarkObservedAt } from './bookmark-metadata.ts';

const START='<!-- bookmark-pilot:managed:start -->';
const END='<!-- bookmark-pilot:managed:end -->';
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const quoted=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').split('\n').map(line=>'> '+line).join('\n');
const date=(value:string|null|undefined)=>value&&Number.isFinite(Date.parse(value))?value:null;
export type KnowledgeBookmark=BookmarkRecord & {source_status?:'captured'|'unavailable'|'deleted'|'unbookmarked'};
export type MarkdownEntry={filename:string;sourceHash:string;managedHash:string};
export type RenderedMarkdown=MarkdownEntry & {sourceKey:string;managed:string;content:string};

export function renderBookmarkMarkdown(item:KnowledgeBookmark,status:LibraryStatus):RenderedMarkdown {
  if(!/^[a-zA-Z0-9_-]{1,160}$/.test(item.id))throw new Error('BOOKMARK_ID_INVALID');
  const url=safeUrl(item.source_url);if(!url)throw new Error('BOOKMARK_SOURCE_INVALID');
  const source=new URL(url);
  if(!['x.com','www.x.com','twitter.com','www.twitter.com'].includes(source.hostname)||source.pathname.match(/\/status\/([^/]+)/)?.[1]!==item.id)throw new Error('BOOKMARK_SOURCE_INVALID');
  const sourceKey='x:post:'+item.id;
  const sourceHash=hash(JSON.stringify({id:item.id,url,text:item.text || '',author:item.author || '',published_at:date(item.published_at)}));
  const fields={bp_schema:1,source_key:sourceKey,source_project:'bookmark-pilot',source_url:url,
    source_status:item.source_status || 'captured',author:item.author || null,display_title:item.ai_title || item.title || null,
    published_at:date(item.published_at),saved_at:null,first_seen_at:date(item.first_seen_at),observed_at:bookmarkObservedAt(item),
    capture_coverage:item.coverage || 'unknown',last_successful_sync_at:date(status.lastSuccessAt),sync_stale:status.stale,source_hash:sourceHash};
  const yaml=Object.entries(fields).map(([key,value])=>key+': '+JSON.stringify(value).replace(/<!--/g,'&lt;!--')).join('\n');
  const body=[
    '---',yaml,'---',START,
    '# '+(item.ai_title || item.title || 'Saved X post '+item.id).replace(/[\r\n]/g,' ').replace(/</g,'&lt;'),
    'Original post: <'+url.replace(/>/g,'%3E').replace(/</g,'%3C')+'>',
    'Publication date: '+(date(item.published_at) || 'unavailable')+'. Actual X save date: unknown.',
    'Capture: '+(item.coverage || 'unknown')+'. Linked article full text: '+(item.coverage==='full'?'captured':'unavailable')+'.',
    'Last successful sync: '+(date(status.lastSuccessAt) || 'unknown')+(status.stale?' — stale; newer bookmarks are unconfirmed.':'.'),
    '## Original post',item.text?quoted(item.text):'Original post text unavailable.',
    '## Generated analysis',quoted([item.ai_title,item.ai_summary,item.ai_why_useful].filter(Boolean).join('\n') || 'No generated analysis available.'),
    '## Bookmark Pilot annotations',quoted(item.notes || 'No app annotations.'),
    '## Video evidence (partial)',quoted(item.video_transcript_excerpt || 'Full transcript unavailable.'),
    ...(item.source_status && item.source_status!=='captured'?['Source availability: '+item.source_status+'. Captured text retained; absence never triggers automatic deletion.']:[]),
    END,
  ].join('\n\n');
  // Obsidian frontmatter must start at byte zero and use a single newline after its delimiter.
  const managed=body.replace(/^---\n\n/,'---\n').replace(/\n\n---\n\n/,'\n---\n\n');
  return {filename:'x-'+item.id+'.md',sourceKey,sourceHash,managedHash:hash(managed),managed,content:managed+'\n\n## Local Obsidian notes\n\n'};
}

export function projectKnowledgeBookmark(item:BookmarkRecord):KnowledgeBookmark {
  return {id:item.id,source_url:item.source_url,text:item.text,title:item.title,author:item.author,ai_title:item.ai_title,ai_summary:item.ai_summary,
    ai_why_useful:item.ai_why_useful,published_at:item.published_at,first_seen_at:item.first_seen_at,observed_at:bookmarkObservedAt(item),coverage:item.coverage,content_hash:item.content_hash,
    notes:item.notes,projects:item.projects,topics:item.topics,reading_state:item.reading_state,ai_tags:item.ai_tags,ai_related_projects:item.ai_related_projects,
    video_transcript_excerpt:item.video_transcript_excerpt,video_key_moments:item.video_key_moments};
}

function managedPrefix(content:string) {
  const start=content.indexOf(START),end=content.indexOf(END);
  if(!content.startsWith('---\n')||start<0||end<start)return null;
  const boundary=end+END.length;
  return {managed:content.slice(0,boundary),suffix:content.slice(boundary)};
}
export function planMarkdownUpdate(rendered:RenderedMarkdown,existing:string|undefined,previous?:MarkdownEntry) {
  const entry:MarkdownEntry={filename:rendered.filename,sourceHash:rendered.sourceHash,managedHash:rendered.managedHash};
  if(existing===undefined)return {kind:previous?'missing-local' as const:'create' as const,entry,content:rendered.content};
  const parsed=managedPrefix(existing);
  if(!parsed)return {kind:'conflict' as const,entry,content:rendered.content};
  const current=hash(parsed.managed);
  if(current===rendered.managedHash)return {kind:'unchanged' as const,entry,content:existing};
  if(!previous||previous.filename!==rendered.filename||current!==previous.managedHash)return {kind:'conflict' as const,entry,content:rendered.content};
  return {kind:'update' as const,entry,content:rendered.managed+parsed.suffix};
}
