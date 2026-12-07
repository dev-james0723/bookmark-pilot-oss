import { describe,expect,it } from 'vitest';
import {
  filterProfessionalFeed,parseFeedCursor,encodeFeedCursor,opaqueFeedSecret,feedSecretHash,
} from '../lib/social-feed';
import type { SocialFeedCandidate } from '../lib/store';

function fixture(patch:Partial<SocialFeedCandidate>={}):SocialFeedCandidate{
  return {
    id:'999000',source_url:'https://x.com/u/status/999000',
    title:'Figma UI design system tutorial with responsive components',
    text:'How to build accessible user interfaces',
    primary_category:'Design',ai_title:null,ai_summary:null,
    ai_tags:['UI','Figma'],ai_related_projects:[],topics:[],projects:[],
    first_seen_at:'2026-11-22T11:00:00Z',
    last_seen_at:'2026-11-22T11:25:00Z',
    analyzed_at:null,...patch,
  };
}
describe('Bookmark Pilot private social feed: consent + category privacy',()=>{
  it('admits grounded professional UI to design team only',()=>{
    const result=filterProfessionalFeed(fixture());
    expect(result?.route).toBe('design');
    expect(result?.primary_category).toBe('Design');
    expect(JSON.stringify(result)).not.toContain('refresh_token');
  });
  it('classifies MCP agents separately from UI design',()=>{
    const result=filterProfessionalFeed(fixture({
      primary_category:'Technology',
      title:'A new MCP skill harness for autonomous agent workflows',
      text:'Engineers use the repository for safe tool calls',
      ai_tags:['mcp','agents'],
    }));
    expect(result?.route).toBe('skills');
  });
  it('never exports unrelated/personal or adult metadata even if contains UI words',()=>{
    for(const row of [
      fixture({title:'NSFW UI Figma components and adult video'}),
      fixture({primary_category:'Personal / Reference'}),
      fixture({primary_category:'Technology',title:'holiday photo',
               text:'memories from the vacation',ai_tags:[]}),
      fixture({title:'Pornographic design framework'}),
    ])expect(filterProfessionalFeed(row)).toBeNull();
  });
  it('encodes and validates a deterministic replay-safe cursor',()=>{
    const row=fixture();
    const cursor=encodeFeedCursor(row);
    const decoded=parseFeedCursor(cursor);
    expect(decoded).toEqual({after:'2026-11-22T11:25:00.000Z',afterId:'999000'});
    expect(parseFeedCursor('not-valid')).toBeNull();
    expect(parseFeedCursor('x'.repeat(250))).toBeNull();
  });
  it('one-time feed token is random, backend sees only hash',()=>{
    const a=opaqueFeedSecret(),b=opaqueFeedSecret();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThan(50);
    expect(feedSecretHash(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(feedSecretHash(a)).not.toBe(a);
  });
});
