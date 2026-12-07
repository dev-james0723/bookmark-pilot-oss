import { NextRequest } from 'next/server';
import { requireCollectionOwnerApi } from '../../../lib/owner-api';
import { readCollectionSnapshot, mutateCollectionSnapshot } from '../../../lib/collection-store';
import { searchCollections } from '../../../lib/collection-actions';
import { collectionResponse, collectionErrorResponse, collectionRequestBody } from '../../../lib/collection-http';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){
  const auth=requireCollectionOwnerApi(request);if(auth.response)return auth.response;
  try{
    const snapshot=await readCollectionSnapshot({ownerId:auth.session.userId});
    const q=request.nextUrl.searchParams.get('q');
    return collectionResponse(q?{...snapshot,search:searchCollections(snapshot,q)}:snapshot);
  }catch(error){return collectionErrorResponse(error);}
}
export async function POST(request:NextRequest){
  const auth=requireCollectionOwnerApi(request);if(auth.response)return auth.response;
  try{return collectionResponse(await mutateCollectionSnapshot({ownerId:auth.session.userId},await collectionRequestBody(request),'owner'));}
  catch(error){return collectionErrorResponse(error);}
}
