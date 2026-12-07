import { expect,it,vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../lib/store',()=>({listStoredBookmarks:async()=>[{id:'first'}],listStoredBookmarkPage:async()=>({data:[{id:'first'}],next_cursor:'first',total_count:200}),getStoredBookmark:async(id:string)=>({id}),listFocusSignals:async()=>[]}));
vi.mock('../lib/video-stream',()=>({createVideoStreamToken:()=>''}));
vi.mock('../app/(app)/library/library-client',()=>({LibraryClient:({bookmarks}:{bookmarks:Array<{id:string}>})=>createElement('p',null,bookmarks.map(b=>b.id).join(','))}));
import Library from '../app/(app)/library/page';
it('opens a cited bookmark outside the first library page by stable ID',async()=>{
  const markup=renderToStaticMarkup(await Library({searchParams:Promise.resolve({bookmark:'older-cited-id'})}));
  expect(markup).toContain('older-cited-id');
});
