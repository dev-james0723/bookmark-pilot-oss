import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { buildVaultGraph } from '../lib/obsidian-graph';
import { handleObsidianNote, type AnnotationDb } from '../supabase/functions/bookmark-pilot-store/obsidian-note';
const localRequire=createRequire(import.meta.url);
const core=localRequire('../integrations/obsidian-bookmark-pilot/core.cjs');
const discovery=localRequire('../integrations/obsidian-bookmark-pilot/discovery.cjs');
const bridge=localRequire('../integrations/obsidian-bookmark-pilot/bridge.cjs');
const {confinedVault}=localRequire('../integrations/obsidian-bookmark-pilot/scope.cjs');
type FakeFile={path:string;basename:string;stat:{size:number};content:string};
class FakeVault{
  files=new Map<string,FakeFile>();
  dirs=new Map<string,{children:unknown[]}>();
  beforeProcess?:()=>void;
  getMarkdownFiles(){return [...this.files.values()];}
  getAbstractFileByPath(path:string){return this.files.get(path)||this.dirs.get(path)||null;}
  async createFolder(path:string){if(this.getAbstractFileByPath(path))throw Error('exists');this.dirs.set(path,{children:[]});}
  async create(path:string,content:string){
    if(this.getAbstractFileByPath(path))throw Error('exists');
    const file={path,basename:path.split('/').at(-1)!.replace(/\.md$/,''),stat:{size:Buffer.byteLength(content)},content};this.files.set(path,file);return file;
  }
  async read(file:FakeFile){return file.content;}
  async process(file:FakeFile,fn:(text:string)=>string){this.beforeProcess?.();file.content=fn(file.content);file.stat.size=Buffer.byteLength(file.content);return file.content;}
}
const item=(id:string,notes='',tags=['Design'])=>({id,source_url:'https://x.com/a/status/'+id,title:'Readable '+id,text:'Raw source [[Private]]',summary:'Summary',tags,notes});
const state=()=>({entries:Object.create(null)});
const pathFor=(id:string)=>core.OWN+'/Readable '+id+'.md';
const external=(id:string,body:string)=>'---\nkind: "bookmark"\ntitle: "Existing"\nsource_url: "https://x.com/a/status/'+id+'"\n---\nOriginal owned by another writer.\n'+core.AC_MARK+'\n'+body;
describe('local discovery and vault-safe two-way synchronization',()=>{
  it('discovers all registered vaults including vault2, ignores stale and duplicate registrations',()=>{
    const root=realpathSync(mkdtempSync(join(tmpdir(),'bp-vault-registry-')));
    try{
      const a=join(root,'Existing Vault'),b=join(root,'vault2');mkdirSync(a);mkdirSync(b);
      const registry=join(root,'obsidian.json');
      writeFileSync(registry,JSON.stringify({vaults:{a:{path:a,open:true},b:{path:b},c:{path:a},d:{path:join(root,'missing')}}}));
      expect(discovery.discover(registry).map((v:{name:string})=>v.name)).toEqual(['Existing Vault','vault2']);
      expect(discovery.publicVaults(discovery.discover(registry),b)).toEqual([{id:'a',name:'Existing Vault',active:false},{id:'b',name:'vault2',active:true}]);
      expect(discovery.normalizedOrigin('https://my-self-host.example')).toBe('https://my-self-host.example');
      expect(()=>discovery.normalizedOrigin('http://public.example')).toThrow();
    }finally{rmSync(root,{recursive:true,force:true});}
  });
  it('imports all supplied X posts idempotently and builds shared metadata wikilinks without copying untrusted raw links',async()=>{
    const v=new FakeVault(),s=state();
    const first=await core.syncBatch(v,s,[item('123'),item('456')]);
    expect(first.results.map((r:{status:string})=>r.status)).toEqual(['created','created']);
    expect(v.files.size).toBe(3);
    const topic=[...v.files.keys()].find(p=>p.startsWith(core.TOPICS))!;
    const note=v.files.get(pathFor('123'))!;
    expect(note.content).toContain('[['+topic.replace(/\.md$/,'')+']]');
    expect(note.content).not.toContain('[[Private]]');
    const repeat=await core.syncBatch(v,s,[item('123'),item('456')]);
    expect(repeat.results.map((r:{status:string})=>r.status)).toEqual(['unchanged','unchanged']);
    const graph=buildVaultGraph(await core.graphProjection(v,{resolvedLinks:{[note.path]:{[topic]:1,'Private/secret.md':1},[pathFor('456')]:{[topic]:1}}}));
    expect(graph.nodes.length).toBe(3);expect(graph.edges.length).toBe(2);
    expect(JSON.stringify(graph)).not.toContain('Private/secret');
  });
  it('keeps one canonical source index current and never recreates broad platform/topic hubs',async()=>{
    const v=new FakeVault(),s=state() as {entries:Record<string,unknown>;sourceIndexHash?:string};
    const policy=localRequire('../integrations/obsidian-bookmark-pilot/graph-policy.cjs');
    const index=policy.sourceIndexBlock(new Map());
    const original='---\nkind: "platform"\ntitle: "X 社群書籤來源"\n---\nUser content retained.\n';
    const source=await v.create(policy.SOURCE_PATH,original+index+'\n');
    s.sourceIndexHash=core.digest(index);
    const result=await core.syncBatch(v,s,[item('123','',['Personal','X','Design']),item('456','',['personal / reference','design','X社群'])]);
    expect(result.sourceIndexStatus).toBe('updated');
    expect(v.files.size).toBe(4);
    expect([...v.files.keys()].some(p=>p.endsWith('/Personal.md')||p.endsWith('/X.md'))).toBe(false);
    expect(source.content.startsWith(original)).toBe(true);
    expect(source.content).toContain('[[Social Intelligence/Topics/Bookmark Pilot/Design]]');
    expect(v.files.get(pathFor('123'))!.content).toContain('bp_topic_labels: ["Personal","X","Design"]');
    source.content=source.content.replace('### 常用知識主題','### My edited index');
    const next=await core.syncBatch(v,s,[item('789','',['New topic'])]);
    expect(next.sourceIndexStatus).toBe('source-index-edited');
    expect(source.content).toContain('### My edited index');
  });
  it('syncs website annotations down, Obsidian annotations up and does not advance unconfirmed writes',async()=>{
    const v=new FakeVault(),s=state();
    await core.syncBatch(v,s,[item('123','initial')]);
    const file=v.files.get(pathFor('123'))!;
    file.content+='\nPrivate handwritten note; never send upstream.\n';
    expect((await core.syncBatch(v,s,[item('123','website edit')])).results[0].status).toBe('downloaded');
    expect(core.annotation(file.content).value).toBe('website edit');
    expect(file.content).toContain('Private handwritten note');
    file.content=core.withAnnotation(file.content,'Obsidian edit');
    const pending=await core.syncBatch(v,s,[item('123','website edit')]);
    expect(pending.uploads).toEqual([{id:'123',expected:'website edit',notes:'Obsidian edit'}]);
    expect(JSON.stringify(pending)).not.toContain('Private handwritten note');
    expect(s.entries['123'].base).toBe(core.digest('website edit'));
    expect((await core.syncBatch(v,s,[item('123','Obsidian edit')])).results[0].status).toBe('unchanged');
    expect(s.entries['123'].base).toBe(core.digest('Obsidian edit'));
    file.content=core.withAnnotation(file.content,'local changed');
    expect((await core.syncBatch(v,s,[item('123','remote changed')])).results[0].status).toBe('annotation-conflict');
    expect(core.annotation(file.content).value).toBe('local changed');
  });
  it('reuses existing AC notes, preserving every pre-existing byte and never creates duplicate post notes',async()=>{
    const v=new FakeVault(),s=state();
    const original=external('123','Handwritten private content.  \n\n');
    const f=await v.create('Social Intelligence/Bookmarks/existing.md',original);
    const result=await core.syncBatch(v,s,[item('123','site annotation')]);
    expect(result.results[0].status).toBe('downloaded');
    expect(f.content.startsWith(original)).toBe(true);
    expect(v.files.size).toBe(1);
    expect(core.annotation(f.content).value).toBe('site annotation');
    await v.create('Social Intelligence/Bookmarks/duplicate.md',original);
    expect((await core.syncBatch(v,s,[item('123','new')])).results[0].status).toBe('duplicate-note');
  });
  it('preserves manual edits, notices deleted files and rejects a real concurrent edit before writing',async()=>{
    const v=new FakeVault(),s=state();
    await core.syncBatch(v,s,[item('123','old')]);
    const file=v.files.get(pathFor('123'))!;
    const original=file.content;
    file.content=file.content.replace('## Original post','## Hand-edited generated area');
    expect((await core.syncBatch(v,s,[item('123','old')])).results[0].status).toBe('managed-region-conflict');
    file.content=original;
    v.beforeProcess=()=>{file.content+='\nConcurrent user edit';};
    expect((await core.syncBatch(v,s,[item('123','new')])).results[0].status).toBe('concurrent-edit');
    expect(file.content).toContain('Concurrent user edit');
    v.files.delete(file.path);
    expect((await core.syncBatch(v,s,[item('123','new')])).results[0].status).toBe('missing-local');
    expect(v.files.has(file.path)).toBe(false);
  });
  it('keeps separate vault states and permits a source note even when a legacy annotation is too large',async()=>{
    const a=new FakeVault(),b=new FakeVault(),sa=state(),sb=state();
    await core.syncBatch(a,sa,[item('123','A')]);await core.syncBatch(b,sb,[item('123','B')]);
    expect(core.annotation(a.files.get(pathFor('123'))!.content).value).toBe('A');
    expect(core.annotation(b.files.get(pathFor('123'))!.content).value).toBe('B');
    const r=await core.syncBatch(a,sa,[item('456','long'.repeat(1000))]);
    expect(r.results[0].status).toBe('created-annotation-conflict');
    expect(a.files.has(pathFor('456'))).toBe(true);
  });
});
describe('actual loopback HTTP protocol',()=>{
  it('requires exact origin, one-time code, same workspace, and explicit local write permission',async()=>{
    const socket=createServer();await new Promise<void>(resolve=>socket.listen(0,'127.0.0.1',resolve));
    const address=socket.address();if(!address||typeof address==='string')throw Error('port unavailable');
    const port=address.port;await new Promise<void>(resolve=>socket.close(()=>resolve()));
    const vault=new FakeVault(),data={...state(),origin:'https://self-host.example',workspace:null,pairing:null,syncAllowed:false};
    let writes=0;
    const app=bridge.createBridge({vault,cache:{resolvedLinks:{}},data,save:async()=>{writes++;},info:async()=>({version:1,activeVault:'vault2',vaults:[{id:'b',name:'vault2',active:true}],syncAllowed:data.syncAllowed}),port});
    await app.listen();
    const endpoint='http://127.0.0.1:'+port;
    const origin=data.origin,workspace='a'.repeat(64);
    const req=(path:string,method='GET',body?:unknown,token?:string,ws=workspace,from=origin)=>fetch(endpoint+path,{method,headers:{Origin:from,...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token,'X-BP-Workspace':ws}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    try{
      expect((await req('/status','GET',undefined,undefined,workspace,'https://evil.example')).status).toBe(403);
      expect((await req('/info')).status).toBe(401);
      const code=app.newPairCode();
      expect((await req('/pair','POST',{code:'invalid',workspace})).status).toBe(403);
      const pair=await req('/pair','POST',{code,workspace});expect(pair.status).toBe(200);
      const dataOut=await pair.json();const token=dataOut.token;
      expect(token).toHaveLength(32);expect(dataOut.activeVault).toBe('vault2');
      expect(JSON.stringify(data)).not.toContain(token);
      expect((await req('/pair','POST',{code,workspace})).status).toBe(403);
      expect((await req('/info','GET',undefined,token,'b'.repeat(64))).status).toBe(401);
      expect((await req('/sync','POST',{items:[item('123')]},token)).status).toBe(403);
      data.syncAllowed=true;
      expect((await req('/sync','POST',{items:[item('123')]},token)).status).toBe(200);
      expect(vault.files.has(pathFor('123'))).toBe(true);
      const graph=await req('/graph','GET',undefined,token);expect(graph.status).toBe(200);
      expect(JSON.stringify(await graph.json())).not.toContain('Raw source');
      expect((await req('/disconnect','POST',undefined,token)).status).toBe(200);
      expect((await req('/info','GET',undefined,token)).status).toBe(401);
      expect(writes).toBeGreaterThanOrEqual(3);
    }finally{await app.close();}
  });
});
describe('store conditional update boundary',()=>{
  it('refuses another owner and uses one atomic matching-ID and matching-old-note write',async()=>{
    let notes='old',updates=0;
    const makeDb=()=>({from:(table:string)=>{
      const filters:Record<string,string>={};let next:string|undefined;
      const q={select:()=>q,update:(value:{notes:string})=>{next=value.notes;return q;},eq:(key:string,value:string)=>{filters[key]=value;return q;},
        maybeSingle:async()=>{if(table==='bookmark_pilot_x_connection')return {data:{user_id:'111'},error:null};
          if(filters.id!=='123'||filters.notes!==notes||next===undefined)return {data:null,error:null};
          notes=next;updates++;return {data:{id:'123',notes},error:null};}};return q;
    }}) as unknown as AnnotationDb;
    const input={action:'compare_and_set_obsidian_note',owner_user_id:'222',id:'123',expected:'old',notes:'new'};
    expect((await handleObsidianNote(makeDb(),input))!.status).toBe(403);
    expect(updates).toBe(0);
    const good={...input,owner_user_id:'111'};
    expect(await (await handleObsidianNote(makeDb(),good))!.json()).toEqual({updated:true});
    expect(await (await handleObsidianNote(makeDb(),{...good,notes:'overwrite'}))!.json()).toEqual({updated:false});
    expect(notes).toBe('new');expect(updates).toBe(1);
  });
});

describe('desktop path confinement',()=>{
  it('filters symbolic links and refuses direct reads, creates and updates outside the authorized scope',async()=>{
    const root=realpathSync(mkdtempSync(join(tmpdir(),'bp-confined-')));
    try{
      mkdirSync(join(root,'Social Intelligence','Bookmarks'),{recursive:true});
      mkdirSync(join(root,'Outside'));
      writeFileSync(join(root,'Outside','unrelated.md'),'unrelated fixture');
      symlinkSync(join(root,'Outside'),join(root,'Social Intelligence','Bookmarks','redirect'));
      const v=new FakeVault();
      const legitimate=await v.create('Social Intelligence/Bookmarks/post.md','fixture');
      const redirected=await v.create('Social Intelligence/Bookmarks/redirect/unrelated.md','fixture');
      const unrelated=await v.create('Outside/unrelated.md','fixture');
      const guard=confinedVault(v,root);
      expect(guard.getMarkdownFiles().map((f:{path:string})=>f.path)).toEqual([legitimate.path]);
      expect(()=>guard.read(redirected)).toThrow('VAULT_SYMLINK_DENIED');
      expect(()=>guard.read(unrelated)).toThrow('VAULT_PATH_DENIED');
      expect(()=>guard.create('Social Intelligence/Bookmarks/redirect/new.md','fixture')).toThrow('VAULT_SYMLINK_DENIED');
      expect(()=>guard.process(redirected,(text:string)=>text)).toThrow('VAULT_SYMLINK_DENIED');
      expect(await guard.read(legitimate)).toBe('fixture');
    }finally{rmSync(root,{recursive:true,force:true});}
  });
});
