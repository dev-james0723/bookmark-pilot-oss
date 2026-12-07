import { NextRequest } from 'next/server';
import { requireCollectionOwnerApi } from '../../../../lib/owner-api';
import { issueCollectionToken, revokeCollectionTokens, submitNativeBindingProof } from '../../../../lib/collection-store';
import { collectionResponse, collectionErrorResponse, collectionRequestBody } from '../../../../lib/collection-http';
import { CollectionError } from '../../../../lib/collection-actions';
export const runtime='nodejs';
export async function POST(request:NextRequest){
  const auth=requireCollectionOwnerApi(request);if(auth.response)return auth.response;
  try{
    const body=await collectionRequestBody(request);
    if(body.action==='verify_binding')return collectionResponse(await submitNativeBindingProof(auth.session.userId,body.proof,body.signature));
    if(body.action==='issue_worker')return collectionResponse(await issueCollectionToken(auth.session.userId,body.collectionId,'worker'));
    if(body.action==='issue')return collectionResponse(await issueCollectionToken(auth.session.userId,body.collectionId));
    if(body.action==='revoke')return collectionResponse(await revokeCollectionTokens(auth.session.userId,body.collectionId));
    throw new CollectionError('invalid-token-action');
  }catch(error){return collectionErrorResponse(error);}
}
