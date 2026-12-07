import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { CollectionError } from './collection-actions';
export const collectionHeaders={'Cache-Control':'private, no-store','Vary':'Cookie, Authorization'};
export function collectionResponse(value:unknown,status=200){return NextResponse.json(value,{status,headers:collectionHeaders});}
export function collectionErrorResponse(error:unknown){
  if(error instanceof CollectionError)return collectionResponse({error:error.message},error.status);
  if(error instanceof ZodError)return collectionResponse({error:'invalid-collection-input',issues:error.issues.map(i=>({path:i.path,message:i.message})).slice(0,10)},400);
  return collectionResponse({error:'collection-operation-failed'},503);
}
export async function collectionRequestBody(request:NextRequest){
  if(Number(request.headers.get('content-length')||0)>4194304)throw new CollectionError('collection-request-too-large',413);
  const contentType=request.headers.get('content-type')||'';
  if(!contentType.includes('application/json'))throw new CollectionError('json-required',415);
  const reader=request.body?.getReader();if(!reader)throw new CollectionError('body-required');
  const chunks:Uint8Array[]=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;
    if(size>4194304){await reader.cancel();throw new CollectionError('collection-request-too-large',413);}chunks.push(value);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new CollectionError('invalid-json');}
}
