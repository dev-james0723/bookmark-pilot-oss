import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildVaultGraph, findVaultPost, isVaultNotePath, obsidianGraphHref, vaultNeighborhood, xPostId, type VaultNote } from '../lib/obsidian-graph';

const note=(path:string,kind:string,title:string,body:string,source=''):VaultNote=>({
  path:'Social Intelligence/'+path+'.md',
  text:'---\nkind: '+JSON.stringify(kind)+'\ntitle: '+JSON.stringify(title)+'\nsource_url: '+JSON.stringify(source)+'\n---\n'+body,
});
describe('existing Obsidian vault projection',()=>{
  const notes=[
    note('Bookmarks/Readable A','bookmark','Readable A','[[Social Intelligence/Topics/Design|design]]\n[[Not present]]\n~~~text\n[[Social Intelligence/Topics/Fake]]\n~~~','https://x.com/old/status/123?x=1'),
    note('Topics/Design','topic','Design','[[Social Intelligence/Bookmarks/Readable A]]\n[[Other]]'),
    note('Topics/Other','topic','Other',''),
    note('Topics/Fake','topic','Fake',''),
    {path:'Shared Brain/Memory/secret.md',text:'---\nkind: "topic"\ntitle: "private"\n---\n'},
    note('Topics/unmanaged','pipeline-status','Not a supported graph node',''),
  ];
  it('reads real links, deduplicates backlinks and ignores fenced source text and out-of-scope notes',()=>{
    const graph=buildVaultGraph(notes);
    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toHaveLength(2);
    expect(graph.unresolved).toBe(1);
    expect(graph.nodes.some(n=>n.title==='private')).toBe(false);
    const focus=findVaultPost(graph,'123')!;
    expect(focus.title).toBe('Readable A');
    expect(vaultNeighborhood(graph,focus.id,1).nodes.map(n=>n.title)).toEqual(['Readable A','Design']);
    expect(vaultNeighborhood(graph,focus.id,2).nodes.map(n=>n.title)).toEqual(['Readable A','Design','Other']);
  });
  it('uses canonical X IDs, refuses spoofed origins and ambiguous matches',()=>{
    expect(xPostId('https://twitter.com/i/status/123')).toBe('123');
    expect(xPostId('https://x.com.evil.test/a/status/123')).toBeUndefined();
    expect(xPostId('https://user@x.com/a/status/123')).toBeUndefined();
    expect(findVaultPost(buildVaultGraph([...notes,note('Bookmarks/B','bookmark','B','','https://x.com/b/status/123')]),'123')).toBeUndefined();
    expect(obsidianGraphHref('123')).toBe('/graph?bookmark=123');
    expect(isVaultNotePath('Social Intelligence/Topics/../secret.md')).toBe(false);
  });
  it('does not fabricate a link for ambiguous bare note names',()=>{
    const graph=buildVaultGraph([
      note('Bookmarks/B','bookmark','B','[[Design]]'),
      note('Topics/Design','topic','Design',''),
      note('Repositories/Design','repository','Design',''),
    ]);
    expect(graph.edges).toEqual([]);
    expect(graph.unresolved).toBe(1);
  });
});
const actualVault=process.env.OBSIDIAN_GRAPH_TEST_SCOPE;
it.skipIf(!actualVault)('reads the actual existing vault without mutating or printing note data',()=>{
  const root=actualVault!;
  const notes:VaultNote[]=[];
  function walk(dir:string,relative:string) {
    for(const entry of readdirSync(dir,{withFileTypes:true})) {
      if(entry.isSymbolicLink()||entry.name.startsWith('.'))continue;
      const path=join(dir,entry.name), rel=relative+'/'+entry.name;
      if(entry.isDirectory())walk(path,rel);
      else if(isVaultNotePath(rel)&&statSync(path).size<=512*1024)notes.push({path:rel,text:readFileSync(path,'utf8')});
    }
  }
  walk(root,'Social Intelligence');
  const graph=buildVaultGraph(notes);
  const mapped=graph.nodes.filter(n=>n.postId);
  expect(mapped.length).toBeGreaterThan(0);
  expect(graph.edges.length).toBeGreaterThan(0);
  const linked=mapped.find(n=>graph.edges.some(e=>e.from===n.id||e.to===n.id));
  expect(linked).toBeDefined();
  expect(findVaultPost(graph,linked!.postId!)).toEqual(linked);
  expect(vaultNeighborhood(graph,linked!.id).nodes.length).toBeGreaterThan(1);
  console.info('Actual vault receipt: '+JSON.stringify({nodes:graph.nodes.length,edges:graph.edges.length,mappedPosts:mapped.length,unresolved:graph.unresolved}));
});
