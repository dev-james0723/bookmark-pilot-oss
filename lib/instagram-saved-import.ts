/** Owner-selected local exports only. No Instagram cookies, hidden API or network fetch. */
const MAX_FILE=100*1024*1024, MAX_JSON=4*1024*1024, MAX_ENTRIES=3000, MAX_ROWS=20000;
const bytes=(s:string)=>new TextEncoder().encode(s).length;
const rec=(v:unknown): v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const rows=(v:unknown):unknown[]=>{
 if(Array.isArray(v))return v;
 if(rec(v)){
  for(const key of ['saved_saved_media','saved_posts','saved_media','saved_items'])if(Array.isArray(v[key]))return v[key] as unknown[];
  if(Array.isArray(v.label_values)||rec(v.string_map_data)||typeof v.href==='string'||typeof v.url==='string')return [v];
 }
 throw new Error('未識別到 Instagram Saved JSON 格式。');
};
function savedUrl(value:unknown){
 if(typeof value!=='string')return '';
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||!['instagram.com','www.instagram.com'].includes(u.hostname)||u.port)return '';
  const m=u.pathname.match(/^\/(p|reel|tv)\/([A-Za-z0-9_-]{1,100})\/?$/);
  return m?'https://www.instagram.com/'+m[1]+'/'+m[2]+'/':'';
 }catch{return '';}
}
function shortText(v:unknown,n:number){return typeof v==='string'?v.slice(0,n):'';}
function explicitGroups(row:Record<string,unknown>){
 const candidates=[{id:row.collection_id,name:row.collection_name}];
 if(rec(row.collection))candidates.push({id:row.collection.id,name:row.collection.name});
 if(Array.isArray(row.collections))for(const part of row.collections)if(rec(part))candidates.push({id:part.id,name:part.name});
 return candidates.flatMap(c=>{
  // Numeric IDs larger than JS's exact integer range must be strings.
  const id=typeof c.id==='string'?c.id:typeof c.id==='number'&&Number.isSafeInteger(c.id)?String(c.id):'';
  return /^\d{1,30}$/.test(id)&&typeof c.name==='string'&&c.name.trim()&&c.name.length<=300?[{id,name:c.name.trim()}]:[];
 });
}
type IGCollection={id:string;name:string;platform:'instagram';sourceAccountId:string;providerCollectionId:string};
type IGItem={id:string;platform:'instagram';sourceUrl:string;sourceId:string;title:string;text:string;author:string;evidence:{kind:'caption'|'alt_text';text:string;sourceUrl:string}[];sourceSavedAt?:string;coverage:{text:boolean;images:false;video:false;transcript:false}};
type IGMembership={collectionId:string;itemId:string;active:true};
export type InstagramBatch={schemaVersion:1;sourceMethod?:'instagram_meta_export'|'instagram_owner_capture';collections:IGCollection[];items:IGItem[];memberships:IGMembership[]};
export type InstagramPreview={batches:InstagramBatch[];collections:number;items:number;memberships:number;unassigned:number;skipped:number;source:'meta_export'|'owner_capture'};
function blank():InstagramBatch{return {schemaVersion:1,collections:[],items:[],memberships:[]};}
function batchesOf(collections:Map<string,IGCollection>,items:Map<string,IGItem>,relations:Map<string,IGMembership>,skipped:number,source:InstagramPreview['source']){
 const groups=new Map<string,IGMembership[]>();
 for(const relation of relations.values()){const list=groups.get(relation.itemId)||[];list.push(relation);groups.set(relation.itemId,list);}
 let batch=blank(),size=100,seen=new Set<string>();
 const batches:InstagramBatch[]=[];
 for(const item of items.values()){
  const m=groups.get(item.id)||[];
  const c=m.map(r=>collections.get(r.collectionId)!).filter(Boolean);
  const estimate=bytes(JSON.stringify(item))+bytes(JSON.stringify(m))+bytes(JSON.stringify(c))+64;
  if(estimate>3*1024*1024||m.length>1000)throw new Error('單篇來源超出安全匯入上限。');
  if(batch.items.length&&(batch.items.length>=1000||size+estimate>3*1024*1024||seen.size+c.length>1000||batch.memberships.length+m.length>20000)){
   batches.push(batch);batch=blank();size=100;seen=new Set();
  }
  for(const col of c)if(!seen.has(col.id)){batch.collections.push(col);seen.add(col.id);}
  batch.items.push(item);batch.memberships.push(...m);size+=estimate;
 }
 if(batch.items.length)batches.push(batch);
 // Preserve observed named collections even when the capture contains no items.
 const included=new Set(batches.flatMap(b=>b.collections.map(c=>c.id)));
 const empty=[...collections.values()].filter(c=>!included.has(c.id));
 for(let i=0;i<empty.length;i+=1000)batches.push({...blank(),collections:empty.slice(i,i+1000)});
 if(!batches.length)throw new Error('未找到可匯入嘅 Instagram 收藏連結或分類。');
 for(const b of batches)b.sourceMethod=source==='meta_export'?'instagram_meta_export':'instagram_owner_capture';
 return {batches,collections:collections.size,items:items.size,memberships:relations.size,unassigned:new Set([...relations.values()].filter(r=>!collections.get(r.collectionId)?.providerCollectionId).map(r=>r.itemId)).size,skipped,source};
}
export function normalizeInstagramExport(documents:unknown[],account:string):InstagramPreview{
 account=account.trim().toLowerCase();
 if(!/^[a-z0-9_.]{1,30}$/.test(account))throw new Error('請輸入 Instagram 帳戶 username（唔需要密碼）。');
 const collections=new Map<string,IGCollection>(),items=new Map<string,IGItem>(),relations=new Map<string,IGMembership>();
 let skipped=0,total=0;
 for(const doc of documents)for(const row of rows(doc)){
  if(++total>MAX_ROWS)throw new Error('匯出檔太大，請選擇只包含 Saved 資料嘅匯出。');
  if(!rec(row)){skipped++;continue;}
  const values=[...(Array.isArray(row.label_values)?row.label_values:[]),...(rec(row.string_map_data)?Object.values(row.string_map_data):[])].filter(rec);
  const link=values.find(v=>savedUrl(v.href));
  const url=savedUrl(link?.href)||savedUrl(row.href)||savedUrl(row.url);
  if(!url){skipped++;continue;}
  const id='ig_'+url.split('/').filter(Boolean).at(-1);
  let item=items.get(id);
  const caption=shortText(row.caption,16000)||shortText(values.find(v=>typeof v.label==='string'&&/caption/i.test(v.label)&&!v.href)?.value,16000);
  if(!item){
   const t=Number(row.timestamp??link?.timestamp);
   const date=Number.isFinite(t)&&t>0&&t<253402300800?new Date(t*1000).toISOString():undefined;
   item={id,platform:'instagram',sourceUrl:url,sourceId:url.split('/').filter(Boolean).at(-1)!,title:'',text:caption,author:shortText(row.title,200),evidence:caption?[{kind:'caption',text:caption,sourceUrl:url}]:[],...(date?{sourceSavedAt:date}:{}),coverage:{text:!!caption,images:false,video:false,transcript:false}};
   items.set(id,item);
  }else if(!item.text&&caption){item.text=caption;item.evidence=[{kind:'caption',text:caption,sourceUrl:url}];item.coverage.text=true;}
  const explicit=explicitGroups(row);
  for(const g of explicit.length?explicit:[{id:'',name:'Instagram Saved — 未確認原始分類'}]){
   const cid='ig_'+account+'_'+(g.id||'unassigned');
   collections.set(cid,{id:cid,name:g.name,platform:'instagram',sourceAccountId:account,providerCollectionId:g.id});
   relations.set(cid+':'+id,{collectionId:cid,itemId:id,active:true});
  }
 }
 // If the same source has a verified explicit collection relationship, the
 // unassigned fallback is not an additional real membership.
 const assigned=new Set([...relations.values()].filter(r=>collections.get(r.collectionId)?.providerCollectionId).map(r=>r.itemId));
 for(const [key,r] of relations)if(assigned.has(r.itemId)&&!collections.get(r.collectionId)?.providerCollectionId)relations.delete(key);
 const activeCollections=new Set([...relations.values()].map(r=>r.collectionId));
 for(const [key] of collections)if(!activeCollections.has(key))collections.delete(key);
 return batchesOf(collections,items,relations,skipped,'meta_export');
}
/** Read only named Saved JSON archive members, with strict central directory and streaming bounds. */
async function archiveDocuments(buffer:ArrayBuffer){
 const a=new Uint8Array(buffer), d=new DataView(buffer);
 const u16=(p:number)=>d.getUint16(p,true), u32=(p:number)=>d.getUint32(p,true);
 let end=-1;
 for(let p=a.length-22;p>=Math.max(0,a.length-65557);p--)if(u32(p)===0x06054b50&&p+22+u16(p+20)===a.length){end=p;break;}
 if(end<0||u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))throw new Error('不支援呢個 ZIP 格式。');
 const count=u16(end+10),size=u32(end+12),start=u32(end+16);
 if(count>MAX_ENTRIES||start+size>end)throw new Error('ZIP 目錄無效或超出安全上限。');
 const docs:unknown[]=[];let pos=start,total=0;
 for(let i=0;i<count;i++){
  if(pos+46>start+size||u32(pos)!==0x02014b50)throw new Error('ZIP 目錄損壞。');
  const flags=u16(pos+8),method=u16(pos+10),compressed=u32(pos+20),plain=u32(pos+24),nl=u16(pos+28),el=u16(pos+30),cl=u16(pos+32),offset=u32(pos+42);
  if(pos+46+nl+el+cl>start+size)throw new Error('ZIP 檔名資料損壞。');
  const name=new TextDecoder().decode(a.subarray(pos+46,pos+46+nl));pos+=46+nl+el+cl;
  if(!/(?:^|\/)(saved_posts|saved_media)\.json$/i.test(name.replaceAll('\\','/')))continue;
  if(flags&1||![0,8].includes(method)||plain>MAX_JSON||plain>Math.max(1,compressed)*300||total+plain>16*1024*1024||offset+30>start||u32(offset)!==0x04034b50)throw new Error('Saved JSON 成員超出安全上限或格式不支援。');
  const from=offset+30+u16(offset+26)+u16(offset+28);
  if(from+compressed>start)throw new Error('ZIP 資料範圍無效。');
  const raw=a.slice(from,from+compressed);
  let body:Uint8Array;
  if(method===0)body=raw;
  else{
   const stream=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
   const reader=stream.getReader();const chunks:Uint8Array[]=[];let n=0;
   try{while(true){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>plain||n>MAX_JSON){await reader.cancel();throw new Error('ZIP 解壓超出安全上限。');}chunks.push(r.value);}}finally{reader.releaseLock();}
   body=new Uint8Array(n);let k=0;for(const chunk of chunks){body.set(chunk,k);k+=chunk.length;}
  }
  if(body.length!==plain)throw new Error('ZIP 資料長度不符。');
  total+=plain;docs.push(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body)));
 }
 if(!docs.length)throw new Error('ZIP 入面未搵到 saved_posts.json 或 saved_media.json；請從 Accounts Center 選擇 Saved 資料及 JSON 格式。');
 return docs;
}
export function normalizeInstagramCapture(documents:unknown[],account:string):InstagramPreview{
 account=account.trim().toLowerCase();
 if(!/^[a-z0-9_.]{1,30}$/.test(account))throw new Error('請輸入 Instagram 帳戶 username。');
 const collections=new Map<string,IGCollection>(),items=new Map<string,IGItem>(),relations=new Map<string,IGMembership>();
 let skipped=0,total=0;
 for(const doc of documents){
  if(!rec(doc)||doc.schemaVersion!==1||!rec(doc._capture)||doc._capture.method!=='owner_browser_dom'||
     (doc._capture.sourceAccountId!==undefined&&(typeof doc._capture.sourceAccountId!=='string'||doc._capture.sourceAccountId.toLowerCase()!==account))||
     !Array.isArray(doc.collections)||!Array.isArray(doc.items)||!Array.isArray(doc.memberships)||
     !doc.collections.length||doc.collections.length>1000||doc.memberships.length>20000)throw new Error('擷取檔格式或帳戶不相符。');
  const alias=new Map<string,string>(),itemAlias=new Map<string,string>();
  for(const c of doc.collections){
   if(!rec(c)||c.platform!=='instagram'||typeof c.id!=='string'||typeof c.sourceAccountId!=='string'||
     c.sourceAccountId.toLowerCase()!==account||typeof c.providerCollectionId!=='string'||
     !/^(?:[0-9]{1,30}|all-posts)$/.test(c.providerCollectionId)||typeof c.name!=='string'||!c.name.trim()||c.name.length>300||
     alias.has(c.id))throw new Error('擷取檔包含未能確認嘅分類 ID。');
   const id='ig_'+account+'_'+c.providerCollectionId;
   alias.set(c.id,id);collections.set(id,{id,name:c.name,platform:'instagram',sourceAccountId:account,providerCollectionId:c.providerCollectionId});
  }
  for(const i of doc.items){
   if(++total>MAX_ROWS)throw new Error('擷取紀錄太多，請分批匯入。');
   if(!rec(i)||i.platform!=='instagram'||typeof i.id!=='string'||itemAlias.has(i.id))throw new Error('擷取來源格式不符。');
   const url=savedUrl(i.sourceUrl);if(!url){skipped++;continue;}
   const id='ig_'+url.split('/').filter(Boolean).at(-1);
   itemAlias.set(i.id,id);
   const evidence:IGItem['evidence']=[];
   if(Array.isArray(i.evidence))for(const e of i.evidence.slice(0,100))if(rec(e)&&(e.kind==='caption'||e.kind==='alt_text')&&!e.collectionId&&typeof e.text==='string'&&e.text.trim())evidence.push({kind:e.kind,text:e.text.slice(0,16000),sourceUrl:url});
   const body=shortText(i.text,16000);
   if(body&&!evidence.some(e=>e.text===body))evidence.unshift({kind:'caption',text:body,sourceUrl:url});
   const existing=items.get(id);
   if(existing){for(const e of evidence)if(!existing.evidence.some(x=>x.kind===e.kind&&x.text===e.text))existing.evidence.push(e);existing.evidence=existing.evidence.slice(0,100);if(!existing.text&&body)existing.text=body;existing.coverage.text=!!existing.text||existing.evidence.length>0;}
   else items.set(id,{id,platform:'instagram',sourceUrl:url,sourceId:url.split('/').filter(Boolean).at(-1)!,title:shortText(i.title,300),text:body,author:shortText(i.author,200),evidence,coverage:{text:!!body||evidence.length>0,images:false,video:false,transcript:false}});
  }
  for(const m of doc.memberships){
   if(!rec(m)||typeof m.collectionId!=='string'||typeof m.itemId!=='string'||!alias.has(m.collectionId))throw new Error('擷取分類關係無效。');
   if(m.active!==true)continue;
   const cid=alias.get(m.collectionId)!,iid=itemAlias.get(m.itemId);
   if(iid)relations.set(cid+':'+iid,{collectionId:cid,itemId:iid,active:true});
  }
 }
 const memberItems=new Set([...relations.values()].map(r=>r.itemId));
 for(const [id] of items)if(!memberItems.has(id))items.delete(id);
 return batchesOf(collections,items,relations,skipped,'owner_capture');
}
export async function readInstagramFiles(files:File[],account:string){
 if(!files.length||files.length>20||files.reduce((n,f)=>n+f.size,0)>MAX_FILE)throw new Error('請選擇最多 20 個 Saved JSON 或 ZIP，總大小不超過 100 MB。');
 const docs:unknown[]=[];
 for(const f of files){
  if(/\.zip$/i.test(f.name)){docs.push(...await archiveDocuments(await f.arrayBuffer()));}
  else if(/\.json$/i.test(f.name)&&f.size<=MAX_JSON){docs.push(JSON.parse(await f.text()));}
  else throw new Error('請選擇 Saved JSON（每個最多 4 MB）或 ZIP。');
 }
 const capture=docs.map(d=>rec(d)&&rec(d._capture)&&d._capture.method==='owner_browser_dom');
 if(capture.some(Boolean)&&!capture.every(Boolean))throw new Error('請分開匯入 Meta 匯出檔同本機擷取紀錄。');
 return capture.every(Boolean)?normalizeInstagramCapture(docs,account):normalizeInstagramExport(docs,account);
}
