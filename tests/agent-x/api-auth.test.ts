import { describe,it,expect,vi } from 'vitest';
import { NextRequest } from 'next/server';
import { randomBytes } from 'node:crypto';
vi.mock('server-only',()=>({}));
import { requireAgentOwner, boundedBody, apiFailure } from '../../lib/agent-x/api';
import { encodeSession } from '../../lib/x-session';
import { encodeOwnerSession, OWNER_COOKIE, OWNER_SESSION_SECONDS } from '../../lib/agent-x/owner-session';
function configure(){const key=randomBytes(32).toString('base64');vi.stubEnv('X_CLIENT_ID','test');vi.stubEnv('X_CLIENT_SECRET','test');vi.stubEnv('TOKEN_ENCRYPTION_KEY',key);vi.stubEnv('APP_URL','https://pilot.example');vi.stubEnv('X_OWNER_USERNAME','owner');return key;}
function request(key:string,username:string,origin='https://pilot.example',expiresAt=Date.now()+100000){const cookie=encodeSession({accessToken:'fixture',expiresAt,scope:'bookmark.read',userId:'owner-id',username},key);return new NextRequest('https://pilot.example/api/agent-x/turns',{method:'POST',headers:{origin,cookie:'bp_x_session='+cookie}});}
describe('Actual Agent X API owner guard',()=>{
  it('rejects a missing session',()=>{configure();const result=requireAgentOwner(new NextRequest('https://pilot.example/api/agent-x/turns',{method:'POST',headers:{origin:'https://pilot.example'}}));expect('response' in result&&result.response.status).toBe(401);});
  it('rejects non-owner and CSRF',()=>{const key=configure();for(const req of [request(key,'other'),request(key,'owner','https://evil.example')]){const result=requireAgentOwner(req);expect('response' in result&&result.response.status).toBe(403);}});
  it('requires renewal of expired legacy OAuth sessions',()=>{const key=configure();const result=requireAgentOwner(request(key,'owner','https://pilot.example',0));expect('response' in result&&result.response.status).toBe(401);});
  it('retains authenticated owner access after the X API token expires, without accepting expired owner sessions',()=>{
    const key=configure();
    const make=(username:string,now=Date.now(),origin='https://pilot.example')=>new NextRequest('https://pilot.example/api/agent-x/turns',{method:'POST',headers:{origin,cookie:OWNER_COOKIE+'='+encodeOwnerSession({id:'owner-id',username},key,now)}});
    expect(requireAgentOwner(make('@Owner'))).toEqual({ownerId:'owner-id'});
    for(const req of [make('other'),make('owner',Date.now(),'https://evil.example')]) {const result=requireAgentOwner(req);expect('response' in result&&result.response.status).toBe(403);}
    const expired=requireAgentOwner(make('owner',Date.now()-OWNER_SESSION_SECONDS*1000-1));expect('response' in expired&&expired.response.status).toBe(401);
    const tampered=new NextRequest('https://pilot.example/api/agent-x/turns',{method:'POST',headers:{origin:'https://pilot.example',cookie:OWNER_COOKIE+'=invalid'}});const invalid=requireAgentOwner(tampered);expect('response' in invalid&&invalid.response.status).toBe(401);
  });
  it('retains owner identity without putting auth tokens in runtime inputs',()=>{const key=configure();expect(requireAgentOwner(request(key,'owner'))).toEqual({ownerId:'owner-id'});});
  it('rejects malformed and oversized input without disclosing runtime errors',async()=>{
    for(const [body,status] of [['{',400],['x'.repeat(18001),413]] as const){
      try { await boundedBody(new NextRequest('https://pilot.example/api/agent-x/turns',{method:'POST',body})); throw new Error('expected-validation-failure'); }
      catch(error){const response=apiFailure(error);expect(response.status).toBe(status);expect(await response.json()).toEqual({error:'invalid-input'});}
    }
    expect(await apiFailure(new Error('private runtime data')).json()).toEqual({error:'agent-runtime-unavailable'});
  });
});
