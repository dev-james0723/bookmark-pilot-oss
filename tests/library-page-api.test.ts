import { afterEach,expect,it,vi } from 'vitest';
import { NextRequest } from 'next/server';
vi.mock('server-only',()=>({}));
vi.mock('../lib/owner-api',()=>({requireOwnerApi:()=>({ownerId:'fixture-owner'})}));
vi.mock('../lib/store',()=>({listStoredBookmarkPage:vi.fn()}));
import { listStoredBookmarkPage } from '../lib/store';
import { verifyVideoStreamToken } from '../lib/video-stream';
import { GET } from '../app/api/library/bookmarks/route';

afterEach(()=>{vi.unstubAllEnvs();vi.resetAllMocks();});
it('returns valid video playback tokens for bookmarks loaded after the initial page',async()=>{
  vi.stubEnv('TOKEN_ENCRYPTION_KEY','fixture-local-only');
  vi.mocked(listStoredBookmarkPage).mockResolvedValue({data:[{id:'123',source_url:'https://x.com/i/status/123',first_seen_at:'2026-09-27',has_video:true}],next_cursor:null,total_count:101});
  const response=await GET(new NextRequest('https://fixture.invalid/api/library/bookmarks?cursor=999'));
  const page=await response.json();
  expect(listStoredBookmarkPage).toHaveBeenCalledWith('999',100,'desc');
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(verifyVideoStreamToken('123',page.data[0].video_stream_token)).toBe(true);
  expect(verifyVideoStreamToken('different-id',page.data[0].video_stream_token)).toBe(false);
});
