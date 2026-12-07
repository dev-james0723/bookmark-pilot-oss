import {createHash} from 'node:crypto';
import {z} from 'zod';
import {CollectionError,applyCollectionMutation} from './collection-actions';
import type {CollectionSnapshot} from './collection-intelligence';

const accountSchema=z.string().regex(/^[a-z0-9_.]{1,30}$/);
const providerSchema=z.string().regex(/^(?:[0-9]{1,30}|all-posts)$/);
const mediaSchema=z.object({
 code:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
 kind:z.enum(['p','reel','tv']),
 caption:z.string().max(16000),
 author:z.string().max(200),
}).strict();
const pageSchema=z.object({account:accountSchema,collection:z.object({providerId:providerSchema,name:z.string().trim().min(1).max(300)}).strict(),
 items:z.array(mediaSchema).max(200)}).strict();
export function instagramSourceTokenHash(header:string|null){
 if(!header||!/^Bearer bp_instagram_source_[A-Za-z0-9_-]{43}$/.test(header))throw new CollectionError('instagram-source-grant-required',401);
 return createHash('sha256').update(header.slice(7)).digest('hex');
}
export function instagramPairInput(input:unknown){
 return z.object({account:accountSchema,fingerprint:z.string().regex(/^[a-f0-9]{64}$/)}).strict().parse(input);
}
export function applyInstagramSourcePage(snapshot:CollectionSnapshot,account:string,raw:unknown){
 const page=pageSchema.parse(raw);
 if(page.account!==account)throw new CollectionError('instagram-account-mismatch',403);
 const cid='ig_'+account+'_'+page.collection.providerId;
 if(new Set(page.items.map(i=>i.code)).size!==page.items.length)throw new CollectionError('duplicate-instagram-source');
 const collection={id:cid,name:page.collection.name,platform:'instagram',sourceAccountId:account,providerCollectionId:page.collection.providerId==='all-posts'?'all-posts':page.collection.providerId};
 const items=page.items.map(i=>{
  const sourceUrl='https://www.instagram.com/'+i.kind+'/'+i.code+'/';
  return {id:'ig_'+i.code,platform:'instagram',sourceUrl,sourceId:i.code,text:i.caption,author:i.author,title:'',tags:[],evidence:i.caption?[{kind:'caption',text:i.caption,sourceUrl}]:[],coverage:{text:!!i.caption,images:false,video:false,transcript:false}};
 });
 const data={schemaVersion:1,collections:[collection],items,memberships:items.map(i=>({collectionId:cid,itemId:i.id,active:true}))};
 const key=createHash('sha256').update(JSON.stringify(data)).digest('hex');
 return applyCollectionMutation(snapshot,{expectedRevision:snapshot.revision,action:'instagram_source_ingest',payload:{data},idempotencyKey:key},'instagram_source');
}
