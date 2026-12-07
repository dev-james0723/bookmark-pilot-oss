import {NextRequest} from 'next/server';
import {requireCollectionOwnerApi} from '../../../../lib/owner-api';
import {collectionResponse,collectionErrorResponse,collectionRequestBody} from '../../../../lib/collection-http';
import {instagramSourceStatus,pairInstagramSource,revokeInstagramSource} from '../../../../lib/collection-store';
import {CollectionError} from '../../../../lib/collection-actions';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const auth=requireCollectionOwnerApi(req);if(auth.response)return auth.response;
 try{return collectionResponse(await instagramSourceStatus(auth.session.userId));}catch(e){return collectionErrorResponse(e);}
}
export async function POST(req:NextRequest){
 const auth=requireCollectionOwnerApi(req);if(auth.response)return auth.response;
 try{
  const body=await collectionRequestBody(req);
  if(body?.action==='pair')return collectionResponse(await pairInstagramSource(auth.session.userId,{account:body.account,fingerprint:body.fingerprint}));
  if(body?.action==='revoke')return collectionResponse(await revokeInstagramSource(auth.session.userId));
  throw new CollectionError('invalid-instagram-source-action');
 }catch(e){return collectionErrorResponse(e);}
}
