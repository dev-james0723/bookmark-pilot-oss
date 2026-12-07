import {describe,it,expect} from 'vitest';
import {normalizePage,classify,mergeSource} from '../lib/domain';
describe('bookmark import',()=>{
 const now='2026-09-23T05:00:00.000Z';
 it('keeps old publication separate from first observation',()=>{const r=normalizePage({data:[{id:'123',text:'GSAP',created_at:'2020-01-01T00:00:00Z'}],meta:{}},now);expect(r.items[0].first_seen_at).toBe(now);expect(r.items[0].published_at).toContain('2020');expect(r.items[0]).not.toHaveProperty('saved_at');});
 it('marks a remaining pagination cursor as partial',()=>expect(normalizePage({data:[],meta:{next_token:'abc'}},now).coverage).toBe('partial'));
 it('marks resource errors as partial, not empty success',()=>expect(normalizePage({errors:[{title:'Unavailable'}],meta:{}},now).coverage).toBe('partial'));
 it('rejects malformed success responses',()=>expect(()=>normalizePage({},now)).toThrow());
 it('deduplicates IDs within one page',()=>expect(normalizePage({data:[{id:'123',text:'a'},{id:'123',text:'a'}],meta:{}},now).items).toHaveLength(1));
 it('uses expanded long-post text but not an invented article body',()=>{const r=normalizePage({data:[{id:'123',text:'short',note_tweet:{text:'full note'},article:{title:'title'}}],meta:{}},now);expect(r.items[0].text).toBe('full note');expect(r.items[0].coverage).toBe('post-only');});
 it('recognizes the current note_post field',()=>expect(normalizePage({data:[{id:'123',text:'short',note_post:{text:'full'}}],meta:{}},now).items[0].text).toBe('full'));
 it('preserves reading decisions and manual labels on reimport',()=>{const old={first_seen_at:'old',reading_state:'used',topics:['custom'],projects:['p1'],notes:'mine',manual_classification:true};const r=mergeSource(old,{first_seen_at:now,text:'new',topics:['ai'],projects:[]});expect(r.first_seen_at).toBe('old');expect(r.topics).toEqual(['custom']);expect(r.reading_state).toBe('used');expect(r.text).toBe('new');});
 it('does not force a personal interest into a work topic',()=>expect(classify('a walk with my dog')).toEqual(['personal']));
 it('classifies concrete motion and video vocabulary',()=>{expect(classify('GSAP Flip')).toContain('design');expect(classify('FFmpeg subtitles')).toContain('video');});
 it('detects attached X video media without inventing video from text',()=>{
  const r=normalizePage({
   data:[{id:'777',text:'demo',attachments:{media_keys:['m1']}}],
   includes:{media:[{media_key:'m1',type:'video',preview_image_url:'https://pbs.twimg.com/x.jpg',duration_ms:42000}]},
   meta:{}
  },now);
  expect(r.items[0].has_video).toBe(true);
  expect(r.items[0].video_analysis_status).toBe('pending');
  expect(r.items[0].media[0].duration_ms).toBe(42000);
 });
});
