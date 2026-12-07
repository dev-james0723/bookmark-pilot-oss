// An owner session plus a pinned, independently operated native verifier are
// both required. A worker token or arbitrary receipt cannot establish a binding.
type Proof={v:1;ownerId:string;collectionId:string;workspaceId:string;agentId:string;expectedRevision:number;verifiedAt:string;proofId:string};
const id=/^[A-Za-z0-9_.-]{1,160}$/;
const fields=['agentId','collectionId','expectedRevision','ownerId','proofId','v','verifiedAt','workspaceId'];
function decode(value:string,bytes:number){
 if(!/^[A-Za-z0-9_-]+$/.test(value))throw new Error('invalid-base64url');
 const data=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
 if(data.length!==bytes)throw new Error('invalid-length');return data;
}
export async function verifiedBindingProof(input:unknown,signature:unknown,ownerId:string,config:{publicKey?:string;workspaceId?:string},time=Date.now()):Promise<Proof|null>{
 try{
  if(typeof input!=='string'||input.length>4096||typeof signature!=='string'||signature.length!==86||
    !config.publicKey||!config.workspaceId)return null;
  const p=JSON.parse(input) as Proof;
  if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).sort().join(',')!==fields.join(',')||
    p.v!==1||typeof p.ownerId!=='string'||!/^\d{1,25}$/.test(p.ownerId)||p.ownerId!==ownerId||
    [p.collectionId,p.workspaceId,p.agentId].some(x=>typeof x!=='string'||!id.test(x))||
    p.workspaceId!==config.workspaceId||!Number.isSafeInteger(p.expectedRevision)||p.expectedRevision<1||
    typeof p.proofId!=='string'||!/^[a-f0-9]{64}$/.test(p.proofId)||
    typeof p.verifiedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(p.verifiedAt))return null;
  const t=Date.parse(p.verifiedAt);
  if(!Number.isFinite(t)||t<time-300000||t>time+30000)return null;
  const key=await crypto.subtle.importKey('raw',decode(config.publicKey,32),{name:'Ed25519'},false,['verify']);
  const ok=await crypto.subtle.verify({name:'Ed25519'},key,decode(signature,64),new TextEncoder().encode(input));
  return ok?p:null;
 }catch{return null;}
}
