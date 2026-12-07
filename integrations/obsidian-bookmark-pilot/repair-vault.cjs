/* eslint-disable @typescript-eslint/no-require-imports */
// Owner-invoked offline maintenance. Never exposed through the paired HTTP bridge.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const crypto=require('node:crypto');
const core=require('./core.cjs');
const policy=require('./graph-policy.cjs');
const {discover}=require('./discovery.cjs');
const MSTART='<!-- bp:managed:start -->', MEND='<!-- bp:managed:end -->';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const yaml=(k,v)=>k+': '+JSON.stringify(v);
const relative=(root,file)=>path.relative(root,file).split(path.sep).join('/');
function read(root,rel){
  const abs=path.join(root,rel);
  if(path.resolve(abs)!==abs||!abs.startsWith(root+path.sep)||fs.realpathSync(abs)!==abs||!fs.statSync(abs).isFile())throw Error('UNSAFE_FILE');
  const bytes=fs.readFileSync(abs);
  const text=bytes.toString('utf8');
  if(!Buffer.from(text).equals(bytes))throw Error('INVALID_UTF8');
  return text;
}
function walk(root,dir,callback){
  if(fs.realpathSync(dir)!==dir)throw Error('UNSAFE_DIRECTORY');
  for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    if(e.name.startsWith('.'))continue;
    const file=path.join(dir,e.name);
    if(e.isSymbolicLink())throw Error('SYMLINK_REQUIRES_MANUAL_REVIEW');
    if(e.isDirectory())walk(root,file,callback);
    else if(e.isFile())callback(relative(root,file),file);
  }
}
function replaceHeader(text,title,labels){
  const end=text.indexOf('\n---\n',4);
  if(!text.startsWith('---\n')||end<0)throw Error('MALFORMED_FRONTMATTER');
  const original=text.slice(4,end).split('\n');
  const lines=original.filter(s=>!/^bp_(?:source_group|topic_labels):/.test(s)).map(s=>s.startsWith('title: ')?yaml('title',title):s);
  if(lines.filter(s=>s.startsWith('title: ')).length!==1)throw Error('TITLE_METADATA_MISSING');
  lines.push(yaml('bp_source_group',policy.SOURCE_TITLE),yaml('bp_topic_labels',policy.allLabels(labels)));
  return '---\n'+lines.join('\n')+text.slice(end);
}
function decode(s){
  return s.replace(/^> ?/gm,'').trim().replace(/&#91;/g,'[').replace(/&#93;/g,']').replace(/&lt;/g,'<').replace(/&amp;/g,'&');
}
function makePlan(root){
  root=fs.realpathSync(root);
  const settings='.obsidian/plugins/bookmark-pilot-bridge/data.json';
  const previousSettings=read(root,settings),state=JSON.parse(previousSettings);
  if(!state.entries||typeof state.entries!=='object')throw Error('MISSING_SYNC_BASELINES');
  const records=new Map(),allNames=new Set(),posts=new Map(),topicLabels=new Map();
  walk(root,path.join(root,core.SCOPE),(p,abs)=>{
    allNames.add(policy.pathKey(p));
    if(!core.scoped(p))return;
    if(fs.statSync(abs).size>512*1024)throw Error('OVERSIZE_SCOPED_NOTE');
    const text=read(root,p),fields=core.meta(text);
    if(!fields)return;
    const r={path:p,text,fields};
    records.set(p,r);
    if(fields.kind==='bookmark'){
      const id=core.sourceId(fields.source_url);
      if(id){if(posts.has(id))throw Error('DUPLICATE_POST_ID');posts.set(id,r);}
    }
    if(fields.kind==='topic'&&fields.title){
      const k=policy.key(fields.title),known=topicLabels.get(k)||[];
      known.push(r);topicLabels.set(k,known);
    }
  });
  const source=records.get(policy.SOURCE_PATH);
  if(!source||source.fields.kind!=='platform')throw Error('CANONICAL_SOURCE_MISSING');
  const sameSource=[...records.values()].filter(r=>r.fields.kind==='platform'&&policy.key(r.fields.title)===policy.key(policy.SOURCE_TITLE));
  if(sameSource.length!==1)throw Error('AMBIGUOUS_CANONICAL_SOURCE');
  const changes=[],renames=new Map(),topicDegrees=new Map(),generated=new Set(),suffixes=new Map();
  const occupied=p=>allNames.has(policy.pathKey(p));
  function reserve(r,folder,title,id,shouldRename){
    if(!shouldRename)return r.path;
    const target=policy.choosePath(folder,title,id,occupied);
    allNames.add(policy.pathKey(target));renames.set(r.path,target);return target;
  }
  // Topics keep every byte. Only the legacy hashed basename changes.
  for(const r of [...records.values()].sort((a,b)=>a.path.localeCompare(b.path))){
    if(!r.path.startsWith(core.TOPICS+'/'))continue;
    if(r.fields.kind!=='topic'||r.fields.bp_schema!=='1'||!r.fields.title)throw Error('UNMANAGED_TOPIC_IN_GENERATED_FOLDER');
    generated.add(r.path);
    const target=reserve(r,core.TOPICS,r.fields.title,policy.key(r.fields.title),/^[a-f0-9]{24}\.md$/.test(path.basename(r.path)));
    if(target!==r.path)changes.push({from:r.path,to:target,before:r.text,after:r.text});
  }
  let fallback=0,recovered=0,placeholder=0,removed=0,unclassified=0,generatedPosts=0;
  for(const [id,r] of [...posts].sort(([a],[b])=>a.localeCompare(b))){
    if(!r.path.startsWith(core.OWN+'/'))continue;
    generated.add(r.path);generatedPosts++;
    if(r.fields.bp_schema!=='1'||r.fields.source_key!=='x:post:'+id)throw Error('UNMANAGED_POST_IN_GENERATED_FOLDER');
    const managed=core.managed(r.text),old=state.entries[id];
    if(!managed||!old?.managedHash||core.digest(managed)!==old.managedHash)throw Error('MANAGED_CONTENT_CONFLICT');
    const suffix=r.text.slice(managed.length);
    suffixes.set(r.path,suffix);
    const raw=managed.match(/## Original post\n([\s\S]*?)\n## Bookmark Pilot summary/);
    const summary=managed.match(/## Bookmark Pilot summary\n([\s\S]*?)\n## Saved metadata topics/);
    if(!raw||!summary)throw Error('MISSING_MANAGED_SECTIONS');
    const title=policy.displayTitle({id,title:r.fields.title,text:decode(raw[1]),summary:decode(summary[1])});
    if(policy.isPlaceholder(r.fields.title)){placeholder++;if(title.startsWith('X 收藏 · 待補標題 · '))fallback++;else recovered++;}
    const target=reserve(r,core.OWN,title,id,/^x-\d{1,25}\.md$/.test(path.basename(r.path)));
    const begin=managed.indexOf(MSTART+'\n');
    const start=managed.indexOf('## Saved metadata topics\n',begin);
    if(begin<0||start<0||!managed.endsWith(MEND))throw Error('UNEXPECTED_MANAGED_FORMAT');
    let labels=[];
    // Preserve previously stored tag metadata on a second run.
    const stored=managed.match(/^bp_topic_labels: (.+)$/m);
    if(stored){
      try{const l=JSON.parse(stored[1]);if(Array.isArray(l)&&l.every(v=>typeof v==='string'))labels=l;}catch{throw Error('INVALID_TAG_METADATA');}
    }
    const links=[];
    const seen=new Set();
    const tail=managed.slice(start+'## Saved metadata topics\n'.length,-MEND.length);
    for(const line of tail.split('\n')){
      if(!line)continue;
      const match=line.match(/^- \[\[(Social Intelligence\/[^\]\n]+)\]\]$/);
      if(!match)throw Error('UNEXPECTED_MANAGED_LINK');
      const ref=match[1]+'.md',topic=records.get(ref);
      if(!topic||!topic.fields.title||!['topic','repository'].includes(topic.fields.kind))throw Error('UNRESOLVED_MANAGED_LINK');
      labels.push(topic.fields.title);
      if(topic.fields.kind==='topic'&&policy.isBroadTopic(topic.fields.title)){removed++;continue;}
      // Only exact normalized title equivalence is merged. Ambiguous titles are not guessed.
      const equivalent=topic.fields.kind==='topic'?topicLabels.get(policy.key(topic.fields.title)):null;
      let canonical=ref;
      if(equivalent?.length>1){
        const owned=equivalent.filter(x=>x.path.startsWith(core.TOPICS+'/'));
        const external=equivalent.filter(x=>!x.path.startsWith(core.TOPICS+'/'));
        if(external.length===1&&owned.length===1)canonical=external[0].path;
      }
      const dest=renames.get(canonical)||canonical;
      if(seen.has(dest)){removed++;continue;}
      seen.add(dest);links.push(dest);
      if(topic.fields.kind==='topic')topicDegrees.set(dest,(topicDegrees.get(dest)||0)+1);
    }
    if(!links.length)unclassified++;
    let prefix=managed.slice(0,start)+'## Saved metadata topics\n'+links.map(p=>'- [['+p.slice(0,-3)+']]\n').join('')+MEND;
    prefix=replaceHeader(prefix,title,labels);
    prefix=prefix.replace(MSTART+'\n# '+r.fields.title.replace(/</g,'&lt;').replace(/\[/g,'&#91;')+'\n',MSTART+'\n# '+title.replace(/</g,'&lt;').replace(/\[/g,'&#91;')+'\n');
    if(core.meta(prefix)?.title!==title||core.sourceId(core.meta(prefix).source_url)!==id||core.managed(prefix)!==prefix)throw Error('POST_IDENTITY_CHANGED');
    const after=prefix+suffix;
    if(core.annotation(after)?.value!==core.annotation(r.text)?.value||!after.endsWith(suffix))throw Error('ANNOTATION_CHANGED');
    if(target!==r.path||after!==r.text)changes.push({from:r.path,to:target,before:r.text,after});
    state.entries[id]={...old,managedHash:core.digest(prefix)};
  }
  const generatedMarkdown=[...records.values()].filter(r=>r.path.startsWith(core.OWN+'/')||r.path.startsWith(core.TOPICS+'/'));
  if(generatedMarkdown.some(r=>!generated.has(r.path)))throw Error('UNRECOGNIZED_GENERATED_NOTE');
  // Audit external references conservatively: do not touch any unrelated user files.
  // Refuse the migration if a legacy basename survives anywhere outside managed regions.
  const oldNames=[...renames.keys()].map(p=>path.basename(p,'.md').toLowerCase());
  if(oldNames.length){
    const checks=new Set(oldNames);
    const mentions=text=>{
      const lower=text.toLowerCase();
      return [...checks].some(name=>lower.includes(name));
    };
    let externalRefCount=0;
    walk(root,root,(p,abs)=>{
      if(!/\.(md|canvas|base)$/i.test(p))return;
      if(fs.statSync(abs).size>10*1024*1024)throw Error('OVERSIZE_LINK_AUDIT_FILE');
      const record=records.get(p);
      if(record&&p.startsWith(core.OWN+'/')&&generated.has(p)){
        if(mentions(suffixes.get(p)||''))externalRefCount++;
        return;
      }
      if(record&&p.startsWith(core.TOPICS+'/')&&generated.has(p)){
        if(mentions(record.text))externalRefCount++;
        return;
      }
      if(mentions(read(root,p)))externalRefCount++;
    });
    if(externalRefCount)throw Error('EXTERNAL_LEGACY_REFERENCES_REQUIRE_NATIVE_RENAME:'+externalRefCount);
  }
  // Preserve the user's native workspace state and bookmark shortcuts. Replace
  // only JSON string tokens exactly equal to a verified old path.
  let workspaceRefsUpdated=0;
  const configRoot=path.join(root,'.obsidian');
  for(const entry of fs.readdirSync(configRoot,{withFileTypes:true})){
    if(!/^(?:workspace[^/]*|graph|bookmarks)\.json$/.test(entry.name))continue;
    if(!entry.isFile()||entry.isSymbolicLink())throw Error('UNSAFE_WORKSPACE_FILE');
    const p='.obsidian/'+entry.name,before=read(root,p);
    JSON.parse(before);
    const after=before.replace(/"(?:\\.|[^"\\])*"/g,literal=>{
      const value=JSON.parse(literal);
      if(!renames.has(value))return literal;
      workspaceRefsUpdated++;
      return JSON.stringify(renames.get(value));
    });
    JSON.parse(after);
    const lower=after.toLowerCase();
    if([...renames.keys()].some(p=>lower.includes(p.toLowerCase())))throw Error('UNRESOLVED_WORKSPACE_LEGACY_REFERENCE');
    if(after!==before)changes.push({from:p,to:p,before,after});
  }
  // Reuse the original source note. Provenance is searchable without turning
  // all bookmarks into a giant source-star; recurring topics are real anchors.
  const anchors=policy.sourceAnchors(topicDegrees),indexBlock=policy.sourceIndexBlock(topicDegrees);
  const region=policy.sourceIndexRegion(source.text);
  let afterSource=source.text;
  if(!region)afterSource=source.text+'\n\n'+indexBlock+'\n';
  else{
    if(region.value!==indexBlock&&state.sourceIndexHash!==core.digest(region.value))throw Error('SOURCE_INDEX_EDITED_OR_STALE');
    afterSource=source.text.slice(0,region.start)+indexBlock+source.text.slice(region.end);
  }
  state.sourceIndexHash=core.digest(indexBlock);
  if(afterSource!==source.text)changes.push({from:source.path,to:source.path,before:source.text,after:afterSource});
  const nextSettings=JSON.stringify(state,null,2);
  if((changes.length||state.sourceIndexHash)&&previousSettings!==nextSettings)changes.push({from:settings,to:settings,before:previousSettings,after:nextSettings});
  const identity=hash(JSON.stringify(changes.map(c=>[c.from,c.to,hash(c.before),hash(c.after)])));
  const summary={plan:identity,scopedNotes:records.size,canonicalPosts:posts.size,duplicatePosts:0,generatedPosts,generatedTopics:generated.size-generatedPosts,renamedPosts:[...renames.keys()].filter(p=>p.startsWith(core.OWN+'/')).length,renamedTopics:[...renames.keys()].filter(p=>p.startsWith(core.TOPICS+'/')).length,placeholderTitles:placeholder,recoveredTitles:recovered,unresolvedTitles:fallback,removedBroadOrDuplicateEdges:removed,unclassifiedPosts:unclassified,sourceTopicAnchors:anchors.length,sourceIndexReused:true,workspaceRefsUpdated,filesToChange:changes.length,annotationsPreserved:generatedPosts};
  return {root,changes,summary};
}
function assertOffline(){
  if(process.platform!=='darwin')throw Error('OFFLINE_APPLY_MACOS_ONLY');
  let running=false;
  try{execFileSync('/usr/bin/pgrep',['-x','Obsidian'],{stdio:'ignore'});running=true;}catch(e){if(e.status!==1)throw e;}
  if(running)throw Error('CLOSE_OBSIDIAN_GRACEFULLY_BEFORE_APPLY');
  try{execFileSync('/usr/sbin/lsof',['-nP','-iTCP:27127','-sTCP:LISTEN'],{stdio:'ignore'});running=true;}catch(e){if(e.status!==1)throw e;}
  if(running)throw Error('BRIDGE_STILL_LISTENING');
}
function atomicWrite(file,text){
  const mode=fs.statSync(file).mode&0o777;
  const temp=path.join(path.dirname(file),'.bp-repair-'+crypto.randomBytes(10).toString('hex'));
  let fd;
  try{
    fd=fs.openSync(temp,'wx',mode);fs.writeFileSync(fd,text,'utf8');fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
    fs.renameSync(temp,file);
  }finally{
    if(fd!==undefined)fs.closeSync(fd);
    if(fs.existsSync(temp))fs.unlinkSync(temp);
  }
}
function apply(plan,backupDir){
  assertOffline();
  const {root,changes,summary}=plan;
  const backup=path.resolve(backupDir);
  if(backup===root||backup.startsWith(root+path.sep)||fs.existsSync(backup))throw Error('SELECT_NEW_BACKUP_OUTSIDE_VAULT');
  if(fs.realpathSync(path.dirname(backup))!==path.dirname(backup))throw Error('UNSAFE_BACKUP_PARENT');
  fs.mkdirSync(backup,{mode:0o700});
  for(const c of changes){
    if(read(root,c.from)!==c.before||c.from!==c.to&&fs.existsSync(path.join(root,c.to)))throw Error('PLAN_CHANGED');
    const copy=path.join(backup,'original',c.from);
    fs.mkdirSync(path.dirname(copy),{recursive:true,mode:0o700});
    fs.copyFileSync(path.join(root,c.from),copy,fs.constants.COPYFILE_EXCL);fs.chmodSync(copy,0o600);
    if(hash(fs.readFileSync(copy))!==hash(c.before))throw Error('BACKUP_MISMATCH');
  }
  fs.writeFileSync(path.join(backup,'plan.json'),JSON.stringify({summary,files:changes.map(c=>({from:c.from,to:c.to,before:hash(c.before),after:hash(c.after)}))},null,2),{flag:'wx',mode:0o600});
  const applied=[];
  try{
    assertOffline();
    for(const c of changes){
      const from=path.join(root,c.from),to=path.join(root,c.to);
      if(read(root,c.from)!==c.before)throw Error('CONCURRENT_EDIT');
      if(c.from!==c.to){
        if(fs.existsSync(to))throw Error('PATH_COLLISION');
        fs.renameSync(from,to);
      }
      applied.push(c);
      if(c.after!==c.before)atomicWrite(to,c.after);
      if(read(root,c.to)!==c.after)throw Error('WRITE_VERIFICATION_FAILED');
    }
    for(const c of changes){
      if(read(root,c.to)!==c.after||c.from!==c.to&&fs.existsSync(path.join(root,c.from)))throw Error('FINAL_VERIFICATION_FAILED');
    }
    const receipt={...summary,applied:true,verifiedFiles:changes.length,backup};
    fs.writeFileSync(path.join(backup,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx',mode:0o600});
    return receipt;
  }catch(error){
    let failures=0;
    for(const c of applied.reverse()){
      try{
        const from=path.join(root,c.from),to=path.join(root,c.to);
        const current=read(root,c.to);
        if(current!==c.before&&current!==c.after)throw Error('CONCURRENT_EDIT');
        if(current!==c.before)atomicWrite(to,c.before);
        if(c.from!==c.to){if(fs.existsSync(from))throw Error('ROLLBACK_COLLISION');fs.renameSync(to,from);}
      }catch{failures++;}
    }
    fs.writeFileSync(path.join(backup,'failure.json'),JSON.stringify({error:error.message,rollbackFailures:failures}),{flag:'wx',mode:0o600});
    throw Error('MIGRATION_FAILED:'+error.message+':ROLLBACK_FAILURES='+failures);
  }
}
function main(argv){
  const get=k=>argv[argv.indexOf(k)+1];
  if(!['plan','apply'].includes(argv[0])||!argv.includes('--vault'))throw Error('Usage: repair-vault.cjs plan|apply --vault <registered-id> [--expected-plan <digest> --backup <new-dir>]');
  const vault=discover().find(v=>v.id===get('--vault'));if(!vault)throw Error('REGISTERED_VAULT_REQUIRED');
  const plan=makePlan(vault.root);
  if(argv[0]==='plan'){console.log(JSON.stringify(plan.summary,null,2));return;}
  if(!argv.includes('--expected-plan')||get('--expected-plan')!==plan.summary.plan||!argv.includes('--backup'))throw Error('PLAN_DIGEST_MISMATCH');
  console.log(JSON.stringify(apply(plan,get('--backup')),null,2));
}
if(require.main===module){try{main(process.argv.slice(2));}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={makePlan,apply};
