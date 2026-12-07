import {NextRequest} from 'next/server';
import {collectionResponse,collectionErrorResponse,collectionRequestBody} from '../../../../../lib/collection-http';
import {instagramSourceProbe,ingestInstagramSourcePage} from '../../../../../lib/collection-store';
import {instagramSourceTokenHash} from '../../../../../lib/instagram-source';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 try{return collectionResponse(await instagramSourceProbe(req.headers.get('authorization')));}
 catch(e){return collectionErrorResponse(e);}
}
export async function POST(req:NextRequest){
 try{
  const header=req.headers.get('authorization');instagramSourceTokenHash(header);
  const body=await collectionRequestBody(req);
  return collectionResponse(await ingestInstagramSourcePage(header,body));
 }catch(e){return collectionErrorResponse(e);}
}
