import {it,expect} from 'vitest';
import {normalizeOwnerRequest} from '../supabase/functions/bookmark-pilot-store/owner-share-request';
it('preserves deployed owner-request normalization while introducing collections',()=>{
 expect(normalizeOwnerRequest('  use this\r\nfor research  ')).toBe('use this\nfor research');
 expect(normalizeOwnerRequest(null)).toBeNull();
 expect(normalizeOwnerRequest('   ')).toBeNull();
 expect(normalizeOwnerRequest('🎹'.repeat(4000))).toBe('🎹'.repeat(4000));
 expect(()=>normalizeOwnerRequest('🎹'.repeat(4001))).toThrow();
 expect(()=>normalizeOwnerRequest('bad\0data')).toThrow();
 expect(()=>normalizeOwnerRequest({request:'injected'})).toThrow();
});
