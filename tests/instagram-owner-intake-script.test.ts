import {it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,statSync,symlinkSync,readdirSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {normalizeInstagramCapture} from '../lib/instagram-saved-import';
it('stages private canonical input once, preserves originals, rejects unsafe output and account mismatch',()=>{
 const root=realpathSync(mkdtempSync(join(tmpdir(),'ig-owner-intake-')));
 const source=join(root,'source'),privateDir=join(root,'private'),out=join(privateDir,'intake');
 mkdirSync(source,{mode:0o700});mkdirSync(privateDir,{mode:0o700});
 const capture={schemaVersion:1,_capture:{method:'owner_browser_dom',sourceAccountId:'fixture',observedAt:'2026-11-29T00:00:00Z'},collections:[{id:'c',name:'Test',platform:'instagram',sourceAccountId:'fixture',providerCollectionId:'123'}],items:[{id:'i',platform:'instagram',sourceUrl:'https://www.instagram.com/p/abc/',evidence:[{kind:'caption',text:'fixture'}]}],memberships:[{collectionId:'c',itemId:'i',active:true}]};
 const original=JSON.stringify(capture);
 writeFileSync(join(source,'capture.json'),original,{mode:0o600});
 writeFileSync(join(source,'unrelated.json'),'{}');
 const run=(target=out)=>spawnSync(process.execPath,['scripts/prepare-instagram-owner-intake.mts',source,target],{encoding:'utf8'});
 try{
  const first=run();expect(first.status,first.stderr).toBe(0);const receipt=JSON.parse(first.stdout);
  expect(receipt).toMatchObject({collections:1,items:1,memberships:1,newFiles:1,coverage:'partial',uploadPerformed:false});
  const output=join(out,receipt.outputFiles[0]);
  expect(statSync(output).mode&0o777).toBe(0o600);
  expect(normalizeInstagramCapture([JSON.parse(readFileSync(output,'utf8'))],'fixture').items).toBe(1);
  const again=run();expect(again.status).toBe(0);expect(JSON.parse(again.stdout).newFiles).toBe(0);
  expect(readFileSync(join(source,'capture.json'),'utf8')).toBe(original);
  const unsafe=join(privateDir,'alias');symlinkSync(out,unsafe);expect(run(unsafe).status).toBe(2);
  writeFileSync(join(source,'foreign.json'),JSON.stringify({...capture,_capture:{...capture._capture,sourceAccountId:'different'}}));
  expect(run().status).toBe(2);expect(readdirSync(out)).toHaveLength(1);
 }finally{rmSync(root,{recursive:true,force:true});}
});
