import { mkdtemp,readFile,writeFile,readdir,rm,realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach,expect,it,vi } from 'vitest';
const interleave=vi.hoisted(()=>({directory:'',run:undefined as undefined|(()=>Promise<void>)}));
vi.mock('node:fs/promises',async importOriginal=>{
  const fs=await importOriginal<typeof import('node:fs/promises')>();
  async function beforeWrite(destination:unknown) {
    if(interleave.run&&String(destination).startsWith(join(interleave.directory,'x-123'))) {
      const run=interleave.run;interleave.run=undefined;await run();
    }
  }
  return {...fs,
    rename:async(...args:Parameters<typeof fs.rename>)=>{await beforeWrite(args[1]);return fs.rename(...args);},
    link:async(...args:Parameters<typeof fs.link>)=>{await beforeWrite(args[1]);return fs.link(...args);},
  };
});
import { exportMarkdownSnapshot } from '../lib/markdown-export';
const item={id:'123',text:'Original wording',source_url:'https://x.com/i/status/123',first_seen_at:'2026-09-27'};
const status={loaded:1,totalStored:1,complete:true,lastSuccessAt:null,observedAt:'2026-10-18T00:00:00Z',stale:true};
afterEach(()=>{interleave.run=undefined;interleave.directory='';});

it.each(['edit','delete'])('preserves an editor %s between checking a note and publishing an update',async action=>{
  const dir=await mkdtemp(join(tmpdir(),'bookmark-export-race-'));interleave.directory=await realpath(dir);
  try {
    await exportMarkdownSnapshot({items:[item],status},dir);
    const filename=join(dir,'x-123.md');
    const initial=await readFile(filename,'utf8');
    const manifest=await readFile(join(dir,'.bookmark-pilot-manifest.json'),'utf8');
    let raced=false;
    interleave.run=async()=>{
      raced=true;
      if(action==='delete')await rm(filename);
      else await writeFile(filename,initial+'\nConcurrent local annotation.\n');
    };
    const result=await exportMarkdownSnapshot({items:[{...item,text:'Updated source wording'}],status},dir);
    expect(raced).toBe(true);
    if(action==='delete')await expect(readFile(filename,'utf8')).rejects.toMatchObject({code:'ENOENT'});
    else expect(await readFile(filename,'utf8')).toBe(initial+'\nConcurrent local annotation.\n');
    expect(result).toMatchObject({updated:0,stagedUpdates:1});
    const copies=(await readdir(dir)).filter(name=>name.includes('.update-'));
    expect(copies).toHaveLength(1);
    expect(await readFile(join(dir,copies[0]),'utf8')).toContain('Updated source wording');
    expect(await readFile(join(dir,'.bookmark-pilot-manifest.json'),'utf8')).toBe(manifest);
  } finally {await rm(dir,{recursive:true,force:true});}
});

it('stages a deterministic update once and leaves local notes in their canonical file',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'bookmark-export-update-'));
  try {
    await exportMarkdownSnapshot({items:[item],status},dir);
    const filename=join(dir,'x-123.md');const original=await readFile(filename,'utf8');
    await writeFile(filename,original+'\nPrivate local annotation.\n');
    for(let i=0;i<2;i++)expect(await exportMarkdownSnapshot({items:[{...item,text:'Updated source wording'}],status},dir)).toMatchObject({updated:0,stagedUpdates:1});
    expect(await readFile(filename,'utf8')).toBe(original+'\nPrivate local annotation.\n');
    const copies=(await readdir(dir)).filter(name=>name.includes('.update-'));
    expect(copies).toHaveLength(1);
    expect(await readFile(join(dir,copies[0]),'utf8')).not.toContain('Private local annotation.');
  } finally {await rm(dir,{recursive:true,force:true});}
});
