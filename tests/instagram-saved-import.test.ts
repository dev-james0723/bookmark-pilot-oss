import {describe,it,expect} from 'vitest';
import {normalizeInstagramExport,normalizeInstagramCapture,readInstagramFiles} from '../lib/instagram-saved-import';
import {applyCollectionMutation} from '../lib/collection-actions';
import {emptyCollectionSnapshot} from '../lib/collection-intelligence';
import {deflateRawSync} from 'node:zlib';

const source='https://www.instagram.com/p/abc/';
const row={href:source,title:'source creator',caption:'Original prompt',timestamp:1700000000};
const account='fixture';
describe('Instagram native export intake',()=>{
 it('preserves exact memberships, deduplicates repeated records, and never invents missing collection IDs',()=>{
  const p=normalizeInstagramExport([{saved_saved_media:[row,{...row,collection_id:'42',collection_name:'Photography'},{...row,collection:{id:'43',name:'Prompts'}},{href:'https://www.instagram.com/reel/xyz/',collection_name:'unproven label'}, {href:'https://evil.example/p/a/'}]}],account);
  expect(p).toMatchObject({collections:3,items:2,memberships:3,unassigned:1,skipped:1});
  expect(p.batches[0].items[0]).toMatchObject({sourceSavedAt:'2023-11-14T22:13:20.000Z',coverage:{text:true,video:false,images:false,transcript:false}});
  let s=emptyCollectionSnapshot();
  for(const batch of p.batches)s=applyCollectionMutation(s,{expectedRevision:s.revision,action:'import_snapshot',payload:{data:batch}},'owner');
  expect(s.items).toHaveLength(2);expect(s.memberships).toHaveLength(3);
  expect(s.coverage.enumeration).toBe('partial');expect(s.coverage.method).toBe('owner_reported_instagram_meta_export');
  expect(s.collections.every(c=>!c.connected&&c.privacyScope==='personal')).toBe(true);
  for(const batch of p.batches)s=applyCollectionMutation(s,{expectedRevision:s.revision,action:'import_snapshot',payload:{data:batch}},'owner');
  expect(s.items).toHaveLength(2);expect(s.memberships).toHaveLength(3);
 });
 it('retains empty observed collections, rejects mismatched source account and untrusted evidence',()=>{
  const capture={schemaVersion:1,_capture:{method:'owner_browser_dom',sourceAccountId:account,enumerationComplete:true},collections:[
    {id:'a',name:'Observed A',platform:'instagram',sourceAccountId:account,providerCollectionId:'42'},
    {id:'b',name:'Observed B',platform:'instagram',sourceAccountId:account,providerCollectionId:'43'}],
    items:[{id:'x',platform:'instagram',sourceUrl:source,evidence:[{kind:'caption',text:'Actual'},{kind:'generated',text:'NOT SOURCE'}]}],memberships:[{collectionId:'a',itemId:'x',active:true}]};
  const p=normalizeInstagramCapture([capture],account);
  expect(p).toMatchObject({collections:2,items:1,memberships:1});
  expect(p.batches.flatMap(b=>b.collections).map(c=>c.name).sort()).toEqual(['Observed A','Observed B']);
  expect(JSON.stringify(p)).not.toContain('NOT SOURCE');
  expect(()=>normalizeInstagramCapture([capture],'other')).toThrow(/帳戶/);
  expect(normalizeInstagramCapture([{...capture,_capture:{method:'owner_browser_dom'}}],account).collections).toBe(2);
  expect(()=>normalizeInstagramCapture([{...capture,_capture:{method:'owner_browser_dom'},collections:[{...capture.collections[0],sourceAccountId:'other'}]}],account)).toThrow();
  expect(()=>normalizeInstagramCapture([{...capture,collections:[{...capture.collections[0],providerCollectionId:''}]}],account)).toThrow();
 });
 it('does not interpret unsafe numeric collection IDs or a third-party link as source evidence',()=>{
  const p=normalizeInstagramExport([[{...row,collection_id:9007199254740992,collection_name:'Unsafe numeric id'},{href:'https://www.instagram.com.evil.example/p/abc/'}]],account);
  expect(p.unassigned).toBe(1);expect(p.skipped).toBe(1);
 });
 it('reads a local compressed ZIP and ignores unrelated members without fetching anything',async()=>{
  // Construct a small real ZIP with a central directory and raw DEFLATE.
  const filename=Buffer.from('saved/saved_posts.json'),raw=Buffer.from(JSON.stringify([row]));
  const packed=deflateRawSync(raw);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(filename.length,26);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(raw.length,24);central.writeUInt16LE(filename.length,28);
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(46+filename.length,12);end.writeUInt32LE(30+filename.length+packed.length,16);
  const zip=Buffer.concat([local,filename,packed,central,filename,end]);
  const file=new File([new Uint8Array(zip)],'instagram.zip');
  expect((await readInstagramFiles([file],account)).items).toBe(1);
  const corrupt=Buffer.from(zip);corrupt.writeUInt32LE(99999999,22);
  // Corrupt central-directory size instead of trusting local header.
  corrupt.writeUInt32LE(99999999,30+filename.length+packed.length+24);
  await expect(readInstagramFiles([new File([new Uint8Array(corrupt)],'corrupt.zip')],account)).rejects.toThrow();
 });
});
