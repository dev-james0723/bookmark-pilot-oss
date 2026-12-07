import { mkdtemp,readFile,writeFile,readdir,rm,symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect,it } from 'vitest';
const markdownPath='../lib/knowledge-markdown';const writerPath='../lib/markdown-export';
const md=await import(markdownPath).catch(()=>({}));const writer=await import(writerPath).catch(()=>({}));
const item={id:'123',text:'Original wording',ai_title:'Generated title',ai_summary:'Generated analysis',source_url:'https://x.com/i/status/123',author:'author',published_at:null,first_seen_at:'2026-09-27T00:00:00Z',observed_at:'2026-09-27T01:00:00Z',coverage:'post-only',notes:'App annotation'};
const status={loaded:1,totalStored:1,complete:true,lastSuccessAt:'2026-09-27T09:00:19Z',observedAt:'2026-10-18T00:00:00Z',stale:true};
it('renders deterministic portable Markdown with stable IDs and explicit provenance gaps',()=>{
  expect(typeof md.renderBookmarkMarkdown).toBe('function');
  const a=md.renderBookmarkMarkdown(item,status);expect(a).toEqual(md.renderBookmarkMarkdown(item,status));
  expect(a.filename).toBe('x-123.md');expect(a.content).toContain('source_key: "x:post:123"');
  expect(a.content).toContain('published_at: null');expect(a.content).toContain('saved_at: null');
  const source=a.content.split('## Original post')[1].split('## Generated analysis')[0];
  expect(source).toContain('Original wording');expect(source).not.toContain('Generated');
  expect(a.content).toContain('Linked article full text: unavailable');expect(a.content).toContain('App annotation');
});
it('preserves local annotations while updating managed content and detects source edits',()=>{
  expect(typeof md.planMarkdownUpdate).toBe('function');
  const old=md.renderBookmarkMarkdown(item,status);const initial=md.planMarkdownUpdate(old,undefined,undefined);
  const existing=old.content+'\nMy local annotation stays verbatim.\n';
  const next=md.renderBookmarkMarkdown({...item,text:'New original'},status);
  const update=md.planMarkdownUpdate(next,existing,initial.entry);
  expect(update.kind).toBe('update');expect(update.content).toContain('New original');expect(update.content).toContain('My local annotation stays verbatim.');
  expect(md.planMarkdownUpdate(next,existing.replace('Original wording','Manual source edit'),initial.entry).kind).toBe('conflict');
  expect(md.planMarkdownUpdate(next,'An unrelated private note',undefined).kind).toBe('conflict');
});
it('rejects traversal IDs and prevents source text from injecting managed markers',()=>{
  expect(typeof md.renderBookmarkMarkdown).toBe('function');
  expect(()=>md.renderBookmarkMarkdown({...item,id:'../outside'},status)).toThrow('BOOKMARK_ID_INVALID');
  expect(()=>md.renderBookmarkMarkdown({...item,source_url:'https://x.com/i/status/999'},status)).toThrow('BOOKMARK_SOURCE_INVALID');
  const result=md.renderBookmarkMarkdown({...item,text:'<!-- bookmark-pilot:managed:end -->'},status);
  expect(result.content.match(/<!-- bookmark-pilot:managed:end -->/g)).toHaveLength(1);
});
it('retries idempotently, retains absent records and does not recreate locally deleted notes',async()=>{
  expect(typeof writer.exportMarkdownSnapshot).toBe('function');
  const dir=await mkdtemp(join(tmpdir(),'bookmark-export-test-'));
  try {
    expect((await writer.exportMarkdownSnapshot({items:[item],status},dir)).created).toBe(1);
    expect((await writer.exportMarkdownSnapshot({items:[item],status},dir)).unchanged).toBe(1);
    await writer.exportMarkdownSnapshot({items:[],status:{...status,loaded:0,totalStored:0}},dir);
    expect(await readFile(join(dir,'x-123.md'),'utf8')).toContain('Original wording');
    await rm(join(dir,'x-123.md'));
    expect((await writer.exportMarkdownSnapshot({items:[item],status},dir)).missingLocal).toBe(1);
    expect(await readdir(dir)).not.toContain('x-123.md');
  } finally {await rm(dir,{recursive:true,force:true});}
});
it('preserves a conflicting note and emits one stable review copy across retries',async()=>{
  expect(typeof writer.exportMarkdownSnapshot).toBe('function');
  const dir=await mkdtemp(join(tmpdir(),'bookmark-export-test-'));
  try {
    await writer.exportMarkdownSnapshot({items:[item],status},dir);
    await writeFile(join(dir,'x-123.md'),'A manually replaced note');
    for(let i=0;i<2;i++)expect((await writer.exportMarkdownSnapshot({items:[{...item,text:'Updated'}],status},dir)).conflicts).toBe(1);
    expect(await readFile(join(dir,'x-123.md'),'utf8')).toBe('A manually replaced note');
    expect((await readdir(dir)).filter(name=>name.includes('.conflict-'))).toHaveLength(1);
  } finally {await rm(dir,{recursive:true,force:true});}
});
it('rejects a symlink destination without touching its external target',async()=>{
  expect(typeof writer.exportMarkdownSnapshot).toBe('function');
  const dir=await mkdtemp(join(tmpdir(),'bookmark-export-test-'));const external=await mkdtemp(join(tmpdir(),'bookmark-export-outside-'));
  try {
    await writeFile(join(external,'private.md'),'Keep');await symlink(join(external,'private.md'),join(dir,'x-123.md'));
    await expect(writer.exportMarkdownSnapshot({items:[item],status},dir)).rejects.toThrow('EXPORT_SYMLINK');
    expect(await readFile(join(external,'private.md'),'utf8')).toBe('Keep');
  } finally {await rm(dir,{recursive:true,force:true});await rm(external,{recursive:true,force:true});}
});
it('refuses an incomplete inventory instead of exporting it as all bookmarks',async()=>{
  expect(typeof writer.exportMarkdownSnapshot).toBe('function');
  const dir=await mkdtemp(join(tmpdir(),'bookmark-export-test-'));
  try {await expect(writer.exportMarkdownSnapshot({items:[item],status:{...status,complete:false}},dir)).rejects.toThrow('INVENTORY_INCOMPLETE');}
  finally {await rm(dir,{recursive:true,force:true});}
});
