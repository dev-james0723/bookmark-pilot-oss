import {describe,it,expect} from 'vitest';
import {createRequire} from 'node:module';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
const require=createRequire(import.meta.url);
const core=require('../integrations/obsidian-bookmark-pilot/core.cjs');
const policy=require('../integrations/obsidian-bookmark-pilot/graph-policy.cjs');
const repair=require('../integrations/obsidian-bookmark-pilot/repair-vault.cjs');

const post=(id:string,title:string,links:string[])=>[
  '---','kind: "bookmark"','title: '+JSON.stringify(title),'source_url: "https://x.com/a/status/'+id+'"','bp_schema: 1','source_key: "x:post:'+id+'"','---','','<!-- bp:managed:start -->','# '+title,'','Original: <https://x.com/a/status/'+id+'>','','## Original post','> A useful real article about safe local agent workflows.','','## Bookmark Pilot summary','> ','','## Saved metadata topics',...links.map(p=>'- [['+p.slice(0,-3)+']]'),'<!-- bp:managed:end -->',''
].join('\n');
const topic=(title:string)=>['---','kind: "topic"','title: '+JSON.stringify(title),'bp_schema: 1','---','','# '+title,'','Bookmark Pilot saved metadata topic.',''].join('\n');
function fixture(){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'bp-graph-repair-')));
  const put=(p:string,t:string)=>{const abs=join(root,p);mkdirSync(dirname(abs),{recursive:true});writeFileSync(abs,t);};
  const broad=core.TOPICS+'/'+'a'.repeat(24)+'.md';
  const specific=core.TOPICS+'/'+'b'.repeat(24)+'.md';
  const originalSource='---\nkind: "platform"\ntitle: "X 社群書籤來源"\n---\nOriginal source and user text.\n';
  put(policy.SOURCE_PATH,originalSource);put(broad,topic('Personal'));put(specific,topic('Agent workflows'));
  const entries:Record<string,{managedHash:string;base:string}>={};
  const files:string[]=[];
  for(const id of ['123','456']){
    const p=core.OWN+'/x-'+id+'.md';
    const text=core.withAnnotation(post(id,'x.com',[broad,specific]),'Handwritten note '+id)+'\nPrivate retained line.\n';
    put(p,text);entries[id]={managedHash:core.digest(core.managed(text)),base:core.digest('Handwritten note '+id)};
    files.push(p);
  }
  const settings='.obsidian/plugins/bookmark-pilot-bridge/data.json';
  put(settings,JSON.stringify({entries,pairedFixture:'keep',syncAllowed:true}));
  put('.obsidian/workspace.json',JSON.stringify({lastOpenFiles:[files[0],specific],unchanged:'layout'},null,2));
  return {root,put,files,settings,originalSource,broad,specific,close:()=>rmSync(root,{recursive:true,force:true})};
}
describe('readable graph identity and conservative relationships',()=>{
  it('creates readable portable collision-safe names without treating arbitrary metadata as a knowledge edge',()=>{
    expect(policy.displayTitle({id:'123456789012',title:'x.com',summary:'',text:'Useful article on reliable local graph workflows. https://x.com/a/status/1'})).toContain('Useful article');
    expect(policy.displayTitle({id:'123456789012',title:'x.com',summary:'',text:'https://t.co/a'})).toBe('X 收藏 · 待補標題 · 56789012');
    expect(policy.specificLabels(['Personal','personal / reference','X','AI','ai','Agent workflows'])).toEqual(['AI','Agent workflows']);
    expect(policy.filenameStem('Code: a/b [graph]')).toBe('Code a b graph');
    const first=policy.choosePath(core.OWN,'Same title','123',()=>false);
    expect(policy.choosePath(core.OWN,'Same title','456',(p:string)=>p===first)).not.toBe(first);
  });
  it('dry-runs only generated files, preserves annotations and source text, and rewrites exact topic links',()=>{
    const f=fixture();
    try{
      const plan=repair.makePlan(f.root);
      expect(plan.summary).toMatchObject({canonicalPosts:2,duplicatePosts:0,renamedPosts:2,renamedTopics:2,removedBroadOrDuplicateEdges:2,recoveredTitles:2,sourceTopicAnchors:1,annotationsPreserved:2,workspaceRefsUpdated:2});
      expect(existsSync(join(f.root,f.files[0]))).toBe(true);
      const posts=plan.changes.filter((c:{from:string})=>f.files.includes(c.from));
      expect(posts).toHaveLength(2);
      for(const c of posts){
        expect(c.to).toContain('A useful real article');
        expect(c.after).toContain('bp_source_group: "X 社群書籤來源"');
        expect(c.after).toContain('bp_topic_labels: ["Personal","Agent workflows"]');
        expect(core.annotation(c.after).value).toBe(core.annotation(c.before).value);
        expect(c.after.slice(core.managed(c.after).length)).toBe(c.before.slice(core.managed(c.before).length));
        expect(c.after).not.toContain('[['+f.broad.slice(0,-3)+']]');
        expect(c.after).toContain('[[Social Intelligence/Topics/Bookmark Pilot/Agent workflows]]');
      }
      const source=plan.changes.find((c:{from:string})=>c.from===policy.SOURCE_PATH);
      expect(source.after.startsWith(f.originalSource)).toBe(true);
      expect(source.after).toContain('[[Social Intelligence/Topics/Bookmark Pilot/Agent workflows]]');
      expect(source.after).toContain('path:"Social Intelligence/Bookmarks/Bookmark Pilot"');
      const workspace=JSON.parse(plan.changes.find((c:{from:string})=>c.from==='.obsidian/workspace.json').after);
      expect(workspace.lastOpenFiles[0]).toBe(posts[0].to);
      expect(workspace.unchanged).toBe('layout');
      const settings=JSON.parse(plan.changes.find((c:{from:string})=>c.from===f.settings).after);
      expect(settings.pairedFixture).toBe('keep');
      expect(settings.sourceIndexHash).toBe(core.digest(policy.sourceIndexRegion(source.after).value));
      // Simulate exactly the planned moves in the isolated fixture, not the live vault.
      for(const c of plan.changes){
        if(c.from!==c.to){rmSync(join(f.root,c.from));f.put(c.to,c.after);}
        else f.put(c.from,c.after);
      }
      expect(repair.makePlan(f.root).summary.filesToChange).toBe(0);
    }finally{f.close();}
  });
  it('refuses a managed-prefix edit or any external legacy filename reference before writing',()=>{
    const f=fixture();
    try{
      f.put('Other/private-note.md','A user link [['+f.files[0].slice(0,-3)+']]');
      expect(()=>repair.makePlan(f.root)).toThrow('EXTERNAL_LEGACY_REFERENCES_REQUIRE_NATIVE_RENAME');
      rmSync(join(f.root,'Other/private-note.md'));
      f.put(f.files[0],readFileSync(join(f.root,f.files[0]),'utf8').replace('## Original post','## User changed this section'));
      expect(()=>repair.makePlan(f.root)).toThrow('MANAGED_CONTENT_CONFLICT');
    }finally{f.close();}
  });
});
