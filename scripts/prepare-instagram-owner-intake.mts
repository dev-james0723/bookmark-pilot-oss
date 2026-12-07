/**
 * Local owner-approved capture spool -> import-ready private batches.
 * No network, no credentials, no shared-vault projection, no source deletion.
 * Repeated runs reuse content-addressed files. The browser revalidates all data.
 */
import { readdir, lstat, readFile, mkdir, open, realpath } from 'node:fs/promises';
import { join, isAbsolute, resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { normalizeInstagramCapture } from '../lib/instagram-saved-import.ts';

const hash=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
async function privateDirectory(path:string){
 if(!isAbsolute(path))throw new Error('absolute_private_directory_required');
 const st=await lstat(path);
 if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077)||await realpath(path)!==resolve(path))
  throw new Error('private_directory_required');
 return path;
}
async function put(path:string,body:string){
 let handle;
 try { handle=await open(path,'wx',0o600); }
 catch(error){
  if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
  const stat=await lstat(path);
  if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o077)||
      stat.size!==Buffer.byteLength(body)||hash(await readFile(path))!==hash(body))throw new Error('private_intake_output_collision');
  return false;
 }
 try {await handle.writeFile(body);await handle.sync();}finally{await handle.close();}
 return true;
}
async function prepare(inbox:string,destination:string){
 if(!isAbsolute(inbox)||!isAbsolute(destination)||resolve(inbox)===resolve(destination))throw new Error('separate_absolute_intake_paths_required');
 const src=await lstat(inbox);if(!src.isDirectory()||src.isSymbolicLink()||await realpath(inbox)!==resolve(inbox))throw new Error('unsafe_source_inbox');
 await privateDirectory(dirname(destination));
 await mkdir(destination,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 await privateDirectory(destination);
 const docs:Record<string,unknown>[]=[];let skipped=0,total=0;
 const entries=(await readdir(inbox)).filter(n=>n.endsWith('.json')).sort();
 if(entries.length>3000)throw new Error('capture_file_count_exceeded');
 for(const name of entries){
  const p=join(inbox,name),st=await lstat(p);
  if(!st.isFile()||st.isSymbolicLink()){skipped++;continue;}
  if(st.size>4*1024*1024)throw new Error('capture_file_too_large');
  total+=st.size;if(total>16*1024*1024)throw new Error('capture_total_size_exceeded');
  const d=JSON.parse(await readFile(p,'utf8'));
  if(d?._capture?.method!=='owner_browser_dom'){skipped++;continue;}
  docs.push(d);
 }
 if(!docs.length)throw new Error('no_owner_capture_files');
 const first=docs[0] as {collections?:{sourceAccountId?:string}[]};
 const account=first.collections?.[0]?.sourceAccountId;
 if(!account)throw new Error('capture_account_missing');
 const result=normalizeInstagramCapture(docs,account);
 const observed=docs.map(d=>String((d._capture as {observedAt?:string})?.observedAt||'')).filter(v=>Number.isFinite(Date.parse(v))).sort().at(-1);
 let newFiles=0;
 const names:string[]=[];
 for(const batch of result.batches){
  const body=JSON.stringify({...batch,_capture:{method:'owner_browser_dom',sourceAccountId:account.toLowerCase(),enumerationComplete:false,contentComplete:false,observedAt:observed}})+'\n';
  if(Buffer.byteLength(body)>4*1024*1024)throw new Error('intake_batch_too_large');
  const filename='instagram-intake-'+hash(body).slice(0,24)+'.json';
  if(await put(join(destination,filename),body))newFiles++;
  names.push(filename);
 }
 const receipt={schemaVersion:1,state:'local_prepared',sourceFiles:docs.length,skippedNonCapture:skipped,collections:result.collections,items:result.items,memberships:result.memberships,unassigned:result.unassigned,coverage:'partial',newFiles,outputFiles:names,uploadPerformed:false};
 console.log(JSON.stringify(receipt));
}
const [inbox,destination]=process.argv.slice(2);
if(!inbox||!destination||process.argv.length!==4){console.error('usage: node scripts/prepare-instagram-owner-intake.mts <absolute-inbox> <private-destination>');process.exit(2);}
try{await prepare(inbox,destination);}catch(e){console.error(JSON.stringify({state:'blocked',reason:e instanceof Error&&/^[a-z0-9_]+$/.test(e.message)?e.message:'intake_validation_failed'}));process.exitCode=2;}
