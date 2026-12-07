import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/20260927034254_bookmark_library_intelligence_v2_p0.sql','utf8');

describe('P0 evidence migration contract', () => {
  it('keeps evidence private and vector search service-only', () => {
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('revoke all on table public.bookmark_pilot_chunks from public, anon, authenticated');
    expect(sql).toContain('grant execute on function public.bookmark_pilot_hybrid_search');
    expect(sql).toContain('to service_role');
  });
  it('uses normalized 384-dimensional inner-product HNSW storage', () => {
    expect(sql).toContain('extensions.vector(384)');
    expect(sql).toContain('using hnsw (embedding extensions.vector_ip_ops)');
  });
  it('ranks normalized vectors by positive inner-product similarity', () => {
    expect(sql).toContain("greatest(0, -(c.embedding <#> query_embedding))");
    expect(sql).not.toContain("1 + (c.embedding <#> query_embedding)");
  });
});
