import { NextRequest } from 'next/server';
import { CollectionError } from '../../../../lib/collection-actions';
import { collectionBearerHash, readScopedCollection, proposeScopedCollection } from '../../../../lib/collection-store';
import { collectionErrorResponse, collectionResponse, collectionRequestBody } from '../../../../lib/collection-http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){
  try{
    const header=request.headers.get('authorization');
    const hash=collectionBearerHash(header);
    return collectionResponse(await readScopedCollection(hash,request.nextUrl.searchParams.get('collectionId'),header?.startsWith('Bearer bp_collection_worker_')===true));
  }catch(error){return collectionErrorResponse(error);}
}
export async function POST(request:NextRequest){
  try{
    const header=request.headers.get('authorization');collectionBearerHash(header);
    if(!header?.startsWith('Bearer bp_collection_worker_'))throw new CollectionError('collection-read-only',403);
    return collectionResponse(await proposeScopedCollection(header,request.nextUrl.searchParams.get('collectionId'),await collectionRequestBody(request)));
  }catch(error){return collectionErrorResponse(error);}
}
