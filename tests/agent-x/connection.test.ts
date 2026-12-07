import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { randomBytes } from 'node:crypto';
vi.mock('server-only',()=>({}));
vi.mock('../../lib/x-oauth',()=>({ fetchXMe: vi.fn(), refreshAccessToken: vi.fn() }));
import { fetchXMe, refreshAccessToken } from '../../lib/x-oauth';
import { encodeSession } from '../../lib/x-session';
import { decodeOwnerSession, encodeOwnerSession, OWNER_COOKIE } from '../../lib/agent-x/owner-session';
import { POST } from '../../app/api/agent-x/connection/route';
import { POST as disconnect } from '../../app/api/x/disconnect/route';
let key:string;
beforeEach(()=>{
  vi.clearAllMocks();key=randomBytes(32).toString('base64');
  for(const [name,value] of Object.entries({X_CLIENT_ID:'fixture',X_CLIENT_SECRET:'fixture-secret',TOKEN_ENCRYPTION_KEY:key,APP_URL:'https://pilot.example',X_OWNER_USERNAME:'owner',BOOKMARK_AGENT_X_ENABLED:'0'}))vi.stubEnv(name,value);
});
function request(username='owner',expired=true,origin='https://pilot.example') {
  const cookie=encodeSession({accessToken:'fixture-access',refreshToken:'fixture-refresh',expiresAt:expired?1:Date.now()+100000,scope:'bookmark.read',userId:'owner-id',username},key);
  return new NextRequest('https://pilot.example/api/agent-x/connection',{method:'POST',headers:{origin,cookie:'bp_x_session='+cookie}});
}
describe('Owner connection renewal',()=>{
  it('refreshes expired X credentials and verifies identity before issuing an independent owner session',async()=>{
    vi.mocked(refreshAccessToken).mockResolvedValue({accessToken:'renewed-access',refreshToken:'renewed-refresh',expiresAt:Date.now()+100000,scope:'bookmark.read'});
    vi.mocked(fetchXMe).mockResolvedValue({id:'owner-id',username:'owner'});
    const response=await POST(request());expect(response.status).toBe(200);
    expect(refreshAccessToken).toHaveBeenCalledWith('fixture-refresh','fixture','fixture-secret',expect.any(AbortSignal));expect(fetchXMe).toHaveBeenCalledWith('renewed-access',expect.any(AbortSignal));
    expect(decodeOwnerSession(response.cookies.get(OWNER_COOKIE)!.value,key).userId).toBe('owner-id');
    expect(response.cookies.get(OWNER_COOKIE)).toMatchObject({httpOnly:true,sameSite:'lax',path:'/',maxAge:2592000});
    expect(JSON.stringify(await response.json())).not.toMatch(/access|refresh|fixture|secret/);
  });
  it('does not refresh on missing session, wrong owner or cross-origin request',async()=>{
    const anonymous=new NextRequest('https://pilot.example/api/agent-x/connection',{method:'POST',headers:{origin:'https://pilot.example'}});
    for(const req of [anonymous,request('other'),request('owner',true,'https://evil.example')])expect((await POST(req)).status).toBeGreaterThanOrEqual(401);
    expect(refreshAccessToken).not.toHaveBeenCalled();expect(fetchXMe).not.toHaveBeenCalled();
  });
  it('does not issue owner access if refresh fails or re-read identity differs',async()=>{
    vi.mocked(refreshAccessToken).mockRejectedValueOnce(new Error('sensitive provider error'));
    const failed=await POST(request());expect(failed.status).toBe(401);expect(failed.cookies.get(OWNER_COOKIE)).toBeUndefined();expect(await failed.json()).toEqual({error:'sign-in-required'});
    vi.mocked(fetchXMe).mockResolvedValue({id:'different-id',username:'owner'});
    const wrong=await POST(request('owner',false));expect(wrong.status).toBe(403);expect(wrong.cookies.get(OWNER_COOKIE)).toBeUndefined();
  });
  it('denies persistence acknowledgement when offline cache clearance is not asserted',async()=>{
    const req=new NextRequest('https://pilot.example/api/x/disconnect',{
      method:'POST',headers:{origin:'https://pilot.example'}});
    const response=await disconnect(req);
    expect(response.headers.get('x-bookmark-collection-cache-clear-required')).toBe('1');
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
  it('does not use X APIs for a valid owner session and disconnect clears it',async()=>{
    const req=new NextRequest('https://pilot.example/api/agent-x/connection',{method:'POST',headers:{origin:'https://pilot.example',cookie:OWNER_COOKIE+'='+encodeOwnerSession({id:'owner-id',username:'owner'},key)}});
    expect((await POST(req)).status).toBe(200);expect(fetchXMe).not.toHaveBeenCalled();expect(refreshAccessToken).not.toHaveBeenCalled();
    const response=await disconnect(req);expect(response.cookies.get(OWNER_COOKIE)?.value).toBe('');expect(response.cookies.get('bp_x_session')?.value).toBe('');
  });
});
