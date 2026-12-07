import { createClient } from "npm:@supabase/supabase-js@2";

const EXPECTED_HASH = "9486c6d8902505032d9e731286ca29b5b22521eae2d911d80377a8688c48a851";
const session = new Supabase.ai.Session('gte-small');

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

function admin() {
  const url = Deno.env.get('SUPABASE_URL')!;
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  const key = keys.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) throw new Error("secret-key-unavailable");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function authorized(req: Request) {
  const supplied = req.headers.get('x-bookmark-sync-secret') || "";
  return !!supplied && await sha256(supplied) === EXPECTED_HASH;
}

async function vector(input: string) {
  return Array.from(await session.run(input.slice(0, 8000), { mean_pool: true, normalize: true }));
}

Deno.serve(async req => {
  try {
    if (!(await authorized(req))) return Response.json({ error: 'unauthorized' }, { status: 401 });
    const body = await req.json(); const db = admin();
    if (body.action === 'search') {
      const query = String(body.query || '').trim().slice(0, 500);
      if (!query) return Response.json({ error: 'query-required' }, { status: 400 });
      const embedding = await vector(query);
      const { data, error } = await db.rpc('bookmark_pilot_hybrid_search', { query_text: query, query_embedding: embedding,
        match_count: Math.min(20, Math.max(1, Number(body.limit) || 8)), filter_project: body.project || null,
        filter_content_type: body.content_type || null, filter_bookmark_ids: body.bookmark_ids || null, video_only: !!body.video_only });
      if (error) throw error; return Response.json({ mode: 'hybrid', evidence: data || [] });
    }
    const requested = Array.isArray(body.chunk_ids) ? body.chunk_ids.slice(0, 50) : null;
    let query = db.from('bookmark_pilot_chunks').select('id,content,embedding_attempts').in('embedding_status',['pending','failed'])
      .lt('embedding_attempts', 4).limit(Math.min(50, Math.max(1, Number(body.limit) || 20)));
    if (requested?.length) query = query.in('id', requested);
    const { data: rows, error } = await query; if (error) throw error;
    const completed: string[] = []; const failed: string[] = [];
    for (const row of rows || []) {
      await db.from('bookmark_pilot_chunks').update({ embedding_status: 'processing', embedding_attempts: Number(row.embedding_attempts || 0) + 1 }).eq('id', row.id);
      try { const embedding = await vector(row.content); const result = await db.from('bookmark_pilot_chunks').update({ embedding,
          embedding_model: 'gte-small', embedding_status: 'complete', embedding_error: null, embedded_at: new Date().toISOString() }).eq('id',row.id);
        if (result.error) throw result.error; completed.push(row.id);
      } catch (error) { failed.push(row.id); await db.from('bookmark_pilot_chunks').update({ embedding_status:'failed',
          embedding_error: String(error).slice(0,500) }).eq('id',row.id); }
    }
    return Response.json({ completed, failed });
  } catch (error) { console.error(error); return Response.json({ error:'embed-failed' }, { status:500 }); }
});
