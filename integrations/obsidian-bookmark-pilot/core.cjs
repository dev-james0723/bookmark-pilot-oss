/* eslint-disable @typescript-eslint/no-require-imports */
const {createHash}=require('node:crypto');
const policy=require('./graph-policy.cjs');
const SCOPE='Social Intelligence';
const OWN=SCOPE+'/Bookmarks/Bookmark Pilot';
const TOPICS=SCOPE+'/Topics/Bookmark Pilot';
const AC_MARK='<!-- Your notes: preserved below -->';
const MANAGED_START='<!-- bp:managed:start -->',MANAGED_END='<!-- bp:managed:end -->';
const NOTE_START='<!-- bp:annotation:start -->',NOTE_END='<!-- bp:annotation:end -->';
const KINDS=new Set(['bookmark','topic','platform','repository','target','research','ac-agent']);
const DIRS=new Set(['Bookmarks','Topics','Platforms','Repositories','Teams and Projects','AC','AC Research']);
const digest=s=>createHash('sha256').update(s,'utf8').digest('hex');
const noteBytes=s=>Buffer.byteLength(s,'utf8');
const linkable=p=>scoped(p)&&!/[\[\]|#^\r\n]/.test(p);
const validId=id=>typeof id==='string'&&/^\d{1,25}$/.test(id);
const normalizeNotes=s=>s.replace(/\r\n/g,'\n');
function validAnnotation(s){return typeof s==='string'&&noteBytes(s)<=2000&&!/<!--\s*bp:(?:annotation|managed):/i.test(s)&&!s.includes('\0');}
function scoped(p){return typeof p==='string'&&p.endsWith('.md')&&p.split('/')[0]===SCOPE&&DIRS.has(p.split('/')[1])&&p.split('/').length>=3&&p.split('/').every(v=>v&&v!=='.'&&v!=='..'&&!v.startsWith('.')&&!v.includes('\\'));}
function sourceId(s){try{const u=new URL(s);if(u.protocol!=='https:'||u.username||u.password||u.port||!['x.com','www.x.com','twitter.com','www.twitter.com'].includes(u.hostname))return null;return u.pathname.match(/^\/[^/]+\/status\/(\d{1,25})(?:\/|$)/)?.[1]||null;}catch{return null;}}
function meta(text){
  const m=text.replace(/^\uFEFF/,'').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);if(!m)return null;
  const fields=Object.create(null);
  for(const line of m[1].split(/\r?\n/)){const f=line.match(/^([a-z_]+):\s*(.+)$/);if(!f)continue;try{const value=JSON.parse(f[2]);if(typeof value==='string'||typeof value==='number')fields[f[1]]=String(value);}catch{fields[f[1]]=f[2].replace(/^['"]|['"]$/g,'').trim();}}
  return fields;
}
function block(text,start,end){
  const a=text.indexOf(start),b=text.indexOf(end);
  if(a<0&&b<0)return null;
  if(a<0||b<a||text.indexOf(start,a+start.length)>=0||text.indexOf(end,b+end.length)>=0)throw new Error('BLOCK_INVALID');
  const inner=text.slice(a+start.length,b);
  if(!inner.startsWith('\n')||!inner.endsWith('\n'))throw new Error('BLOCK_INVALID');
  return {start:a,end:b+end.length,value:inner.slice(1,-1)};
}
function annotation(text){return block(text,NOTE_START,NOTE_END);}
function withAnnotation(text,value){
  if(!validAnnotation(value))throw new Error('ANNOTATION_INVALID');
  const existing=annotation(text),next=NOTE_START+'\n'+value+'\n'+NOTE_END;
  if(existing)return text.slice(0,existing.start)+next+text.slice(existing.end);
  return text+'\n\n## Bookmark Pilot synced annotation\n\n'+next+'\n';
}
function annotationPlan(local,remote,base){
  local=normalizeNotes(local);remote=normalizeNotes(remote);
  if(!validAnnotation(local)||!validAnnotation(remote))return 'conflict';
  if(local===remote)return 'same';
  if(base===undefined){
    if(!local)return 'download';
    if(!remote)return 'upload';
    return 'conflict';
  }
  const l=digest(local),r=digest(remote);
  return l===base?'download':r===base?'upload':'conflict';
}
function clean(s,max){return String(s||'').replace(/[\r\n]/g,' ').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max);}
function escapeSource(s){return String(s||'').slice(0,20000).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/\[/g,'&#91;').replace(/\]/g,'&#93;').split('\n').map(line=>'> '+line).join('\n');}
const yaml=(key,value)=>key+': '+JSON.stringify(value);
function readablePath(vault,folder,title,id){
  const names=new Set(vault.getMarkdownFiles().map(f=>policy.pathKey(f.path)));
  return policy.choosePath(folder,title,id,p=>names.has(policy.pathKey(p))||!!vault.getAbstractFileByPath(p));
}
function topicContent(title){return ['---',yaml('kind','topic'),yaml('title',title),yaml('bp_schema',1),'---','','# '+title,'','Bookmark Pilot saved metadata topic.',''].join('\n');}
function rendered(item,topics){
  const title=policy.displayTitle(item);
  const front=['---',yaml('kind','bookmark'),yaml('title',title),yaml('source_url',item.source_url),yaml('bp_schema',1),yaml('source_key','x:post:'+item.id),yaml('bp_source_group',policy.SOURCE_TITLE),yaml('bp_topic_labels',policy.allLabels(item.tags)),'---',''].join('\n');
  const body=[MANAGED_START,'# '+title.replace(/</g,'&lt;').replace(/\[/g,'&#91;'),'','Original: <'+item.source_url.replace(/</g,'%3C').replace(/>/g,'%3E')+'>','','## Original post',escapeSource(item.text),'','## Bookmark Pilot summary',escapeSource(item.summary),'','## Saved metadata topics',...topics.map(t=>'- [['+t.replace(/\.md$/,'')+']]'),MANAGED_END].join('\n');
  return front+body+'\n\n';
}
function managed(text){
  const region=block(text,MANAGED_START,MANAGED_END);
  if(!region||!text.startsWith('---\n'))return null;
  return text.slice(0,region.end);
}
function validateItem(i){
  if(!i||!validId(i.id)||sourceId(i.source_url)!==i.id||typeof i.title!=='string'||typeof i.text!=='string'||typeof i.summary!=='string'||typeof i.notes!=='string'||!Array.isArray(i.tags)||i.tags.length>25||i.tags.some(t=>typeof t!=='string'))throw new Error('INVALID_ITEM');
  if(noteBytes(i.title)>1000||noteBytes(i.text)>80000||noteBytes(i.summary)>32000||noteBytes(i.notes)>64000)throw new Error('ITEM_TOO_LARGE');
}
async function ensureFolder(vault,p){
  const parts=p.split('/');let current='';
  for(const part of parts){current+=(current?'/':'')+part;const existing=vault.getAbstractFileByPath(current);
    if(!existing){try{await vault.createFolder(current);}catch{if(!vault.getAbstractFileByPath(current))throw new Error('CREATE_FOLDER_FAILED');}}
    else if(!Array.isArray(existing.children))throw new Error('FOLDER_COLLISION');}
}
async function index(vault){
  const files=vault.getMarkdownFiles().filter(f=>scoped(f.path));
  if(files.length>20000)throw new Error('VAULT_SCOPE_TOO_LARGE');
  const posts=new Map(),topics=new Map(),records=[];
  for(const file of files){
    if(file.stat.size>512*1024)continue;
    const text=await vault.read(file),fields=meta(text);
    if(!fields||!KINDS.has(fields.kind))continue;
    const record={file,path:file.path,fields,text};records.push(record);
    if(fields.kind==='bookmark'){
      const id=sourceId(fields.source_url);if(id)posts.set(id,[...(posts.get(id)||[]),record]);
    }else if(fields.kind==='topic'){
      const key=policy.key(fields.title||file.basename);
      topics.set(key,[...(topics.get(key)||[]),record]);
    }
  }
  return {posts,topics,records};
}
async function graphProjection(vault,cache){
  const {records}=await index(vault),allowed=new Set(records.map(r=>r.path));
  // Only explicit graph metadata and resolved link targets, never note bodies.
  const notes=[];
  for(const record of records){
    const f=record.fields;
    const links=Object.keys(cache.resolvedLinks?.[record.path]||{}).filter(p=>allowed.has(p)&&linkable(p));
    const header=['---',yaml('kind',f.kind),yaml('title',clean(f.title||record.file.basename,220)),...(f.kind==='bookmark'&&sourceId(f.source_url)?[yaml('source_url',f.source_url)]:[]),'---',''];
    notes.push({path:record.path,text:header.concat(links.map(p=>'[['+p.replace(/\.md$/,'')+']]')).join('\n')});
  }
  return notes;
}
async function ensureTopicPaths(vault,topics,item){
  const tags=policy.specificLabels(item.tags),paths=[];
  for(const title of tags){
    const key=policy.key(title),existing=topics.get(key)||[];
    if(existing.length===1){if(linkable(existing[0].path))paths.push(existing[0].path);continue;}
    if(existing.length>1)continue;
    await ensureFolder(vault,TOPICS);
    const p=readablePath(vault,TOPICS,title,key);
    if(vault.getAbstractFileByPath(p))continue;
    const file=await vault.create(p,topicContent(title));topics.set(key,[{path:p,file}]);paths.push(p);
  }
  return paths;
}
async function refreshSourceIndex(vault,state,records,posts,topics){
  // The original platform note is owned by the user/other automation. Only
  // refresh a region previously installed by the explicit offline repair.
  if(typeof state.sourceIndexHash!=='string')return 'not-configured';
  const sources=records.filter(r=>r.path===policy.SOURCE_PATH&&r.fields.kind==='platform');
  if(sources.length!==1)return 'source-unavailable';
  const record=sources[0],current=await vault.read(record.file);
  const region=policy.sourceIndexRegion(current);
  if(!region||digest(region.value)!==state.sourceIndexHash)return 'source-index-edited';
  const allowed=new Set();
  for(const [key,entries] of topics){
    if(!policy.isBroadTopic(key)&&entries.length===1&&linkable(entries[0].path))allowed.add(entries[0].path);
  }
  const degrees=new Map();
  for(const matches of posts.values()){
    if(matches.length!==1)continue;
    const r=matches[0];if(!r.path.startsWith(OWN+'/')||r.fields?.bp_schema!=='1')continue;
    const prefix=managed(r.text);if(!prefix)continue;
    const seen=new Set();
    for(const m of prefix.matchAll(/^- \[\[(Social Intelligence\/Topics\/[^\]\n]+)\]\]$/gm)){
      const p=m[1]+'.md';
      if(allowed.has(p)&&!seen.has(p)){seen.add(p);degrees.set(p,(degrees.get(p)||0)+1);}
    }
  }
  const block=policy.sourceIndexBlock(degrees);
  if(block===region.value)return 'unchanged';
  const next=current.slice(0,region.start)+block+current.slice(region.end);
  await vault.process(record.file,text=>{if(text!==current)throw Error('CONCURRENT_EDIT');return next;});
  state.sourceIndexHash=digest(block);return 'updated';
}
async function syncBatch(vault,state,items){
  if(!Array.isArray(items)||items.length>50||new Set(items.map(i=>i?.id)).size!==items.length)throw new Error('INVALID_BATCH');
  items.forEach(validateItem);
  const {posts,topics,records}=await index(vault);
  const results=[],uploads=[];
  for(const item of items){
    const id=item.id,remote=normalizeNotes(item.notes),old=state.entries[id],matches=posts.get(id)||[];
    if(matches.length>1){results.push({id,status:'duplicate-note'});continue;}
    if(!matches.length&&old){results.push({id,status:'missing-local'});continue;}
    const remoteValid=validAnnotation(remote);
    let record=matches[0];
    if(record&&!remoteValid){results.push({id,status:'annotation-too-large-or-invalid'});continue;}
    try{
      if(!record){
        const paths=await ensureTopicPaths(vault,topics,item);
        await ensureFolder(vault,OWN);
        const p=readablePath(vault,OWN,policy.displayTitle(item),id);
        if(vault.getAbstractFileByPath(p)){results.push({id,status:'path-collision'});continue;}
        const prefix=rendered(item,paths);
        const text=withAnnotation(prefix,remoteValid?remote:'');
        const file=await vault.create(p,text);
        state.entries[id]={managedHash:digest(managed(text)),...(remoteValid?{base:digest(remote)}:{})};
        posts.set(id,[{file,path:p,text,fields:meta(text)}]);results.push({id,status:remoteValid?'created':'created-annotation-conflict'});continue;
      }
      const external=!record.path.startsWith(OWN+'/')||record.fields.bp_schema!=='1';
      const before=record.text;
      // A pre-existing note owned by a different writer may only be annotated
      // inside its documented preserved user section.
      if(external&&!before.includes(AC_MARK)){results.push({id,status:'existing-unmanaged-note'});continue;}
      const parsed=annotation(before);
      if(external&&parsed&&parsed.start<before.indexOf(AC_MARK)){results.push({id,status:'annotation-boundary-conflict'});continue;}
      if(!parsed&&old?.base){results.push({id,status:'annotation-removed'});continue;}
      const local=parsed?normalizeNotes(parsed.value):'';
      if(!validAnnotation(local)){results.push({id,status:'annotation-invalid'});continue;}
      const plan=annotationPlan(local,remote,old?.base);
      if(plan==='conflict'){results.push({id,status:'annotation-conflict'});continue;}
      let next=before,newManagedHash=old?.managedHash;
      if(!external){
        const current=managed(before);
        if(!current){results.push({id,status:'managed-region-conflict'});continue;}
        if(old?.managedHash&&digest(current)!==old.managedHash){results.push({id,status:'managed-region-conflict'});continue;}
        // Refresh only generated metadata links; user-written links outside
        // the managed region stay byte-for-byte intact.
        const previousLinks=[...current.matchAll(/^- \[\[(Social Intelligence\/(?:Topics|Repositories)\/[^\]\n]+)\]\]$/gm)].map(m=>m[1]+'.md');
        const desired=rendered(item,old?.managedHash?await ensureTopicPaths(vault,topics,item):previousLinks);
        const desiredManaged=managed(desired);
        if(old?.managedHash){next=desiredManaged+before.slice(current.length);newManagedHash=digest(desiredManaged);}
        else if(digest(current)===digest(desiredManaged))newManagedHash=digest(current);
        else {results.push({id,status:'unverified-managed-region'});continue;}
      }
      if(plan==='download'||!parsed)next=withAnnotation(next,remote);
      if(next!==before){
        await vault.process(record.file,current=>{if(current!==before)throw new Error('CONCURRENT_EDIT');return next;});
        record.text=next;
      }
      if(plan==='upload'){
        uploads.push({id,expected:item.notes,notes:local});
        // Do not advance the baseline until a later authenticated remote read
        // confirms the CAS succeeded; failed uploads are safe to retry.
        state.entries[id]={...old,...(newManagedHash?{managedHash:newManagedHash}:{})};
        results.push({id,status:'upload-pending'});
      }else{
        state.entries[id]={...(newManagedHash?{managedHash:newManagedHash}:{}),base:digest(remote)};
        results.push({id,status:plan==='download'?'downloaded':'unchanged'});
      }
    }catch(error){results.push({id,status:error?.message==='CONCURRENT_EDIT'?'concurrent-edit':'local-error'});}
  }
  let sourceIndexStatus='not-configured';
  try{sourceIndexStatus=await refreshSourceIndex(vault,state,records,posts,topics);}catch{sourceIndexStatus='source-index-conflict';}
  return {results,uploads,sourceIndexStatus};
}
module.exports={SCOPE,OWN,TOPICS,AC_MARK,NOTE_START,NOTE_END,scoped,meta,sourceId,annotation,withAnnotation,annotationPlan,validAnnotation,rendered,managed,digest,validateItem,index,graphProjection,syncBatch};
