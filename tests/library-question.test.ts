import { expect,it } from 'vitest';
import * as evidence from '../lib/library-evidence';
it('clears busy state and obsolete evidence after a rejected library request',async()=>{
  const busy:boolean[]=[];const results:unknown[]=[];
  expect(typeof evidence.runLibraryQuestion).toBe('function');
  await evidence.runLibraryQuestion('memory',{busy:value=>busy.push(value),result:value=>results.push(value)},async()=>{throw new Error('offline');});
  expect(busy).toEqual([true,false]);expect(results).toEqual([expect.objectContaining({evidence:[],error:'library-request-failed'})]);
});
it('recovers from malformed JSON and HTTP failure without treating them as answers',async()=>{
  expect(typeof evidence.runLibraryQuestion).toBe('function');
  for(const response of [new Response('bad'),Response.json({answer:'wrong',evidence:[{}]},{status:503})]) {
    let result:unknown;
    await evidence.runLibraryQuestion('query',{busy:()=>{},result:value=>{result=value;}},async()=>response);
    expect(result).toMatchObject({error:'library-request-failed',evidence:[]});
  }
});
