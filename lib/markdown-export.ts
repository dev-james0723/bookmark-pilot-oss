import { mkdir,lstat,readFile,open,rename,unlink,link,realpath } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { renderBookmarkMarkdown,planMarkdownUpdate,type KnowledgeBookmark,type MarkdownEntry } from './knowledge-markdown.ts';
import type { LibraryStatus } from './library-inventory';

const MANIFEST='.bookmark-pilot-manifest.json';
type Manifest={version:1;entries:Record<string,MarkdownEntry>};
export async function exportMarkdownSnapshot(snapshot:{items:KnowledgeBookmark[];status:LibraryStatus},directory:string) {
  if(!snapshot?.status?.complete||snapshot.status.loaded!==snapshot.items?.length||snapshot.status.totalStored!==snapshot.items?.length)throw new Error('INVENTORY_INCOMPLETE');
  if(!directory||!Array.isArray(snapshot.items)||snapshot.items.length>50000)throw new Error('EXPORT_INPUT_INVALID');
  if(new Set(snapshot.items.map(item=>item.id)).size!==snapshot.items.length)throw new Error('EXPORT_DUPLICATE_ID');
  const rendered=snapshot.items.map(item=>renderBookmarkMarkdown(item,snapshot.status));
  await mkdir(directory,{recursive:true,mode:0o700});
  if((await lstat(directory)).isSymbolicLink())throw new Error('EXPORT_SYMLINK');
  const root=await realpath(resolve(directory));
  const target=(filename:string)=>{if(!/^[a-zA-Z0-9_.-]+$/.test(filename)||filename==='.'||filename==='..')throw new Error('EXPORT_PATH_INVALID');return join(root,filename);};
  async function read(filename:string) {
    try {const stat=await lstat(target(filename));if(stat.isSymbolicLink())throw new Error('EXPORT_SYMLINK');if(!stat.isFile())throw new Error('EXPORT_NOT_FILE');return await readFile(target(filename),'utf8');}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  }
  async function write(filename:string,content:string,expected:string|undefined) {
    // Only adapter-owned metadata may be replaced. Editors do not honor our lock,
    // so existing note files are never safe destinations for read-then-rename.
    if(expected!==undefined&&filename!==MANIFEST)throw new Error('EXPORT_REPLACEMENT_FORBIDDEN');
    const temporary='.'+filename+'.'+randomUUID()+'.tmp';const tmp=target(temporary);
    const file=await open(tmp,'wx',0o600);
    try {await file.writeFile(content,'utf8');await file.sync();} finally {await file.close();}
    try {
      if(await read(filename)!==expected)throw new Error('EXPORT_CONCURRENT_EDIT');
      if(expected===undefined){await link(tmp,target(filename));await unlink(tmp);}else await rename(tmp,target(filename));
    } finally {await unlink(tmp).catch(()=>undefined);}
  }
  let lock;
  try {lock=await open(target('.bookmark-pilot-export.lock'),'wx',0o600);}catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('EXPORT_IN_PROGRESS');throw error;}
  const result={created:0,updated:0,stagedUpdates:0,unchanged:0,conflicts:0,missingLocal:0,files:[] as string[],reviewFiles:[] as string[]};
  try {
    await lock.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));
    let previousManifest=await read(MANIFEST);
    const manifest:Manifest=previousManifest?JSON.parse(previousManifest):{version:1,entries:Object.create(null)};
    if(manifest.version!==1||!manifest.entries||typeof manifest.entries!=='object'||Array.isArray(manifest.entries))throw new Error('EXPORT_MANIFEST_INVALID');
    for(const [key,entry] of Object.entries(manifest.entries)) {
      if(!/^x:post:[a-zA-Z0-9_-]{1,160}$/.test(key)||entry.filename!=='x-'+key.slice(7)+'.md'||!/^[a-f0-9]{64}$/.test(entry.managedHash)||!/^[a-f0-9]{64}$/.test(entry.sourceHash))throw new Error('EXPORT_MANIFEST_INVALID');
    }
    for(const document of rendered) {
      const existing=await read(document.filename);
      const plan=planMarkdownUpdate(document,existing,manifest.entries[document.sourceKey]);
      if(plan.kind==='conflict') {
        result.conflicts++;const filename=document.filename.replace(/\.md$/,'.conflict-'+document.managedHash.slice(0,16)+'.md');
        if(await read(filename)===undefined)await write(filename,document.content,undefined);
        result.reviewFiles.push(filename);
        continue;
      }
      if(plan.kind==='missing-local'){result.missingLocal++;continue;}
      if(plan.kind==='update') {
        const filename=document.filename.replace(/\.md$/,'.update-'+document.managedHash.slice(0,16)+'.md');
        const content=document.managed+'\n\n## Pending review\n\nMerge only the managed region into [['+document.filename.replace(/\.md$/,'')+']]. Local annotations remain in that file and are not copied here.\n';
        if(await read(filename)===undefined)await write(filename,content,undefined);
        result.stagedUpdates++;result.reviewFiles.push(filename);
        // The canonical file has not advanced, so retain its prior checkpoint.
        continue;
      }
      if(plan.kind==='create')await write(document.filename,plan.content,undefined);
      result[plan.kind==='create'?'created':'unchanged']++;result.files.push(document.filename);
      manifest.entries[document.sourceKey]=plan.entry;
      const next=JSON.stringify(manifest,null,2)+'\n';
      if(next!==previousManifest){await write(MANIFEST,next,previousManifest);previousManifest=next;}
    }
    return result;
  } finally {await lock.close();await unlink(target('.bookmark-pilot-export.lock'));}
}
