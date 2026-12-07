import {describe,it,expect} from 'vitest';
import {createHash,randomBytes} from 'node:crypto';
import {safeNext,safeUrl,authorizeUrl,pkce,seal,unseal,validState} from '../lib/security';
describe('trust boundaries',()=>{
 it.each(['https://evil.example','//evil.example','/\\evil.example','/%2f%2fevil.example','/api/x/connect',null])('rejects unsafe return path %s',x=>expect(safeNext(x)).toBe('/today'));
 it('keeps an entry deep link and filters',()=>expect(safeNext('/library?topic=design&entry=123')).toBe('/library?topic=design&entry=123'));
 it.each(['javascript:alert(1)','data:text/html,x','file:///etc/passwd','http://example.com','https://a:b@example.com'])('rejects unsafe source %s',x=>expect(safeUrl(x)).toBeNull());
 it('retains a secure public source',()=>expect(safeUrl('https://example.com/article')).toBe('https://example.com/article'));
 it('uses fresh 256-bit PKCE secrets and S256',()=>{const a=pkce(),b=pkce();expect(a.state).not.toBe(b.state);expect(a.verifier.length).toBeGreaterThanOrEqual(43);expect(a.challenge).toBe(createHash('sha256').update(a.verifier).digest('base64url'));});
 it('asks only for read and offline scopes',()=>{const u=new URL(authorizeUrl('client','https://pilot.example','state','challenge'));expect(u.origin).toBe('https://x.com');expect(u.searchParams.get('scope')).toBe('bookmark.read tweet.read users.read offline.access');expect(u.searchParams.get('code_challenge_method')).toBe('S256');expect(u.searchParams.get('redirect_uri')).toBe('https://pilot.example/api/x/callback');});
 it('rejects wrong or empty state',()=>{expect(validState('abc','abd')).toBe(false);expect(validState('','')).toBe(false);expect(validState('abc','abc')).toBe(true);});
 it('encrypts at rest and authenticates owner/purpose',()=>{const k=randomBytes(32).toString('base64');const a=seal({access_token:'secret'},k,'tokens:user1');expect(a).not.toContain('secret');expect(unseal(a,k,'tokens:user1')).toEqual({access_token:'secret'});expect(()=>unseal(a,k,'tokens:user2')).toThrow();expect(()=>unseal(a.slice(0,-4)+'xxxx',k,'tokens:user1')).toThrow();});
 it('does not accept a weak encryption key',()=>expect(()=>seal({},'weak','x')).toThrow());
});
