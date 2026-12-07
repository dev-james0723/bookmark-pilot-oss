import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {NextRequest} from 'next/server';
const mocks=vi.hoisted(()=>({owner:vi.fn(),connection:vi.fn(),bookmark:vi.fn(),focus:vi.fn(),video:vi.fn()}));
vi.mock('../lib/owner-api',()=>({requireOwnerApi:mocks.owner}));
vi.mock('../lib/store',()=>({getStoredConnection:mocks.connection,getStoredBookmark:mocks.bookmark,listFocusSignals:mocks.focus}));
vi.mock('../lib/video-stream',()=>({createVideoStreamToken:mocks.video}));
import {GET} from '../app/api/library/bookmark/route';
const req=(id:string)=>new NextRequest('https://fixture.invalid/api/library/bookmark?id='+id);
beforeEach(()=>{
  mocks.owner.mockReturnValue({session:{username:'owner',userId:'111'},config:{owner:'owner'}});
  mocks.connection.mockResolvedValue({userId:'111'});
  mocks.bookmark.mockResolvedValue({id:'123',has_video:true,source_url:'https://x.com/a/status/123'});
  mocks.focus.mockResolvedValue([]);mocks.video.mockReturnValue('fixture-playback');
});
afterEach(()=>vi.resetAllMocks());
describe('single saved post endpoint',()=>{
  it('validates canonical post IDs and signed-in owner binding',async()=>{
    expect((await GET(req('../bad'))).status).toBe(400);
    mocks.owner.mockReturnValueOnce({session:{username:'another',userId:'222'},config:{owner:'owner'}});
    expect((await GET(req('123'))).status).toBe(403);
    mocks.connection.mockResolvedValueOnce({userId:'222'});
    expect((await GET(req('123'))).status).toBe(403);
    expect(mocks.bookmark).not.toHaveBeenCalled();
  });
  it('returns existing reader data with private no-store and reports missing records honestly',async()=>{
    const r=await GET(req('123'));expect(r.status).toBe(200);expect(r.headers.get('Cache-Control')).toBe('private, no-store');
    expect((await r.json()).bookmark).toMatchObject({id:'123',video_stream_token:'fixture-playback'});
    mocks.bookmark.mockResolvedValueOnce(null);expect((await GET(req('456'))).status).toBe(404);
  });
});
