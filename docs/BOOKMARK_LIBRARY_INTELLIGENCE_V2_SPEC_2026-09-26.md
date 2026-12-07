# Bookmark Library Intelligence v2 — Engineering Spec

Date: 2026-09-26
Project: Bookmark Pilot
Repository: /Users/ouxianxing/Documents/Bookmark Pilot
Verified branch at discovery: implementation/website
Verified HEAD at discovery: e3e6468774cd28b4e2fc8ba6064fd11f38b7f46c

## 0. Safety / repository state

The working tree is currently dirty with substantial existing Bookmark Pilot work, including Ask My Library, actions, notifications, offline support, Watch It, taxonomy/intelligence, API routes, and Supabase function changes.

Rules for implementation:
- DO NOT reset, clean, discard, overwrite, or blindly stash existing user work.
- DO NOT assume the current uncommitted files are disposable.
- Before implementation, re-check branch, HEAD, git status, repo instructions, and active worktrees.
- If isolation is required, preserve the current dirty state first and create an isolated worktree only from a baseline that contains the required existing features.
- This spec is additive. Do not rebuild features that already exist.

## 1. Current verified baseline

### Application
Already present:
- Ask My Library UI and POST /api/library/ask.
- Current library search is lexical/token substring matching in lib/library-search.ts.
- Bookmark action model and UI: Use this, Watch source, Remember decision.
- Action schema already supports task, project_note, implementation, prompt, research_question, send_to_agent.
- Focus signals and project/topic relevance scoring.
- Daily Picks with relevance, freshness, actionability, resurfacing, and diversity scoring.
- Basic clusters based on primary_category + primary_tag.
- Research-gap detection and resurfacing.
- Daily/weekly briefs.
- Push/email notification infrastructure.
- Watch It video queue, summaries, key moments/timestamps, transcript excerpt, tags, thumbnails, prioritization.
- Offline/PWA work exists and is out of scope for this intelligence pass.

### Production Supabase
Verified project: bookmark-pilot (jsenndjvkwwfxyqdlxss), active/healthy.

Observed live data at discovery:
- 33 bookmarks.
- 24 video-analysis rows.
- 13 focus signals.
- 5 daily picks.

Existing live tables include:
- bookmark_pilot_bookmarks
- bookmark_pilot_video_analysis
- bookmark_pilot_focus_signals
- bookmark_pilot_daily_picks
- bookmark_pilot_briefs
- bookmark_pilot_notifications
- bookmark_pilot_notification_rules
- bookmark_pilot_push_subscriptions
- bookmark_pilot_actions
- bookmark_pilot_watched_sources
- bookmark_pilot_decisions
- bookmark_pilot_video_control
- sync/X connection tables

The live database contains more migrations/schema than the single migration file currently visible in the local repo. Treat migration drift as a real issue. Before changing schema, inspect live migrations and create a proper new local migration using the current Supabase CLI workflow. Do not invent a migration history.

### Current gaps
- No semantic/vector retrieval.
- vector extension is available in Supabase but was not installed at discovery.
- Ask Library currently returns matching rows but does not produce grounded answers with evidence citations.
- Video search cannot semantically search across transcript segments; only a transcript excerpt and key moments are stored.
- Current clusters are category/tag buckets, not meaning-based clusters.
- Project relevance exists in scoring, but there is no full Project Radar experience that proactively explains "this saved item helps project X now".
- No canonical cross-source grouping/semantic duplicate model.
- No evidence-backed contradiction/consensus layer.
- No robust staleness/newer-version system.
- No single reusable retrieval layer shared by Ask Library, Watch It search, resurfacing, Project Radar, and graph intelligence.

## 2. Product decision

The next version is not "more bookmark management." It is a shared intelligence layer that turns saved material into retrievable evidence and project-aware actions.

North-star interaction:
"What can my library help me with today?"

Every intelligence feature should reuse the same evidence model:
1. retrieve relevant bookmark/chunk evidence;
2. show source and timestamp where available;
3. explain why it is relevant;
4. offer a useful action;
5. never invent evidence that is not stored.

## 3. Scope and priority

### P0 — build now
A. Evidence/chunk model.
B. Semantic + lexical hybrid retrieval.
C. Ask My Library grounded answers with citations.
D. Cross-video transcript/timestamp retrieval.
E. Project Radar using existing focus signals.
F. Contextual action buttons using the existing action table.
G. Retrieval tests and a bilingual relevance benchmark.

### P1 — after P0 is verified
H. Semantic idea clusters and cluster summaries.
I. Context-aware resurfacing using semantic/project similarity.
J. Canonical duplicate/grouping model.
K. Evidence-backed consensus/contradiction analysis.

### P2 — later
L. Staleness/newer-version monitoring.
M. Operational knowledge-graph edges.
N. Longitudinal interest model / curiosity map.

## 4. P0 architecture

### 4.1 Shared chunk/evidence table

Create a new table rather than placing one embedding directly on bookmark_pilot_bookmarks. A bookmark may have multiple evidence units, especially video timestamps.

Proposed table: public.bookmark_pilot_chunks

Fields:
- id uuid primary key default gen_random_uuid()
- bookmark_id text not null references bookmark_pilot_bookmarks(id) on delete cascade
- chunk_kind text not null
  - post
  - ai_summary
  - video_transcript
  - video_key_moment
  - note
  - decision
- chunk_index integer not null default 0
- content text not null
- start_seconds real null
- end_seconds real null
- metadata jsonb not null default '{}'
- content_hash text not null
- embedding extensions.vector(384) null
- embedding_model text null
- embedding_status text not null default 'pending'
- embedded_at timestamptz null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

Constraints/indexes:
- unique(bookmark_id, chunk_kind, chunk_index, content_hash)
- btree(bookmark_id)
- btree(embedding_status)
- HNSW index for normalized 384-d embeddings using vector_ip_ops after vector extension is enabled.
- Apply RLS. Preserve the project's current private-owner/service access model. Do not grant broad anon/authenticated table access.

Why chunks:
- one post can expose post text + AI analysis separately;
- one video can expose multiple timestamped segments;
- retrieved evidence can deep-link to a precise timestamp;
- re-embedding changed chunks is cheap;
- future claims/graph edges can cite chunk IDs.

### 4.2 Embedding choice

Default first implementation:
- Supabase Edge Functions built-in Supabase.ai.Session('gte-small')
- 384 dimensions
- mean_pool: true
- normalize: true
- no new external embedding API required

Supabase docs currently document native gte-small inference inside Edge Functions and pgvector-based semantic search:
- https://supabase.com/docs/guides/functions/examples/semantic-search
- https://supabase.com/docs/guides/ai/semantic-search

Important bilingual gate:
James frequently queries in Traditional Chinese/Cantonese while saved source material is often English. Do not assume gte-small cross-lingual quality is sufficient.

Create a small checked-in retrieval benchmark with at least:
- 10 English queries
- 10 Traditional-Chinese/Cantonese queries that should retrieve English bookmarks
- expected bookmark IDs / acceptable top-5 matches

Acceptance:
- target >= 85% expected-hit rate in top 5 across the benchmark.
- If the Chinese/Cantonese cross-language benchmark fails materially, keep the provider interface and switch only the embedding provider to an approved multilingual model. Do not silently add a paid provider.

### 4.3 Chunk generation

Create one deterministic chunk builder shared by backfill and incremental updates.

For normal X/bookmark content:
- post chunk: ai_title/title + text
- analysis chunk: ai_summary + ai_why_useful + primary tag/category + AI tags + related projects
- notes/decisions may become separate chunks only when non-empty

Avoid duplicating identical text across chunks.

For video:
- key moments become timestamped chunks.
- full transcript segments are preferred.
- target segment size: roughly 30-60 seconds or ~350-600 tokens, preserving timestamps.
- do not fabricate transcript text.
- if only video_transcript_excerpt exists, create partial evidence and mark metadata.coverage = "partial".

Extend the Watch It pipeline so future completed videos can persist real transcript segments without returning the entire transcript through the LLM structured result. Prefer extracting caption/transcript artifacts directly from the Watch It workflow or media transcription step, then chunk deterministically. If the current Watch It skill does not expose full transcript artifacts, inspect it before changing the worker and document the limitation.

### 4.4 Embedding pipeline

Create a Supabase Edge Function, for example:
- supabase/functions/bookmark-pilot-embed/index.ts

Responsibilities:
- authenticate using the same private/server-side model as the existing store function;
- accept a bounded batch of chunk IDs;
- load pending chunks;
- run gte-small;
- write embedding/model/status/embedded_at;
- handle each chunk independently;
- return completed/failed IDs.

For this small private library, avoid overengineering initially.
Preferred P0:
- app/store writes or backfill create/update chunks with embedding_status=pending;
- an owner-protected or secret-protected batch endpoint/cron drains pending chunks;
- retry failures with capped attempts/status.

If implementation uses pgmq/pg_cron, follow current Supabase automatic-embeddings docs and preserve strict function permissions. Do not place callable SECURITY DEFINER functions in public without explicit execute revocation/authorization.

### 4.5 Hybrid retrieval

Create one reusable server retrieval function/service. Example:
- lib/library-retrieval.ts
- database RPC for vector candidates
- lexical scoring remains available as a fallback and as a second signal

Inputs:
- query
- limit
- optional project
- optional content type
- optional bookmark IDs
- optional videoOnly

Candidate signals:
- semantic vector similarity
- current lexical/token score
- primary tag/category match
- project match
- freshness only when appropriate
- exact author/source match
- timestamp/key-moment bonus for video-specific queries

Do not use freshness to bury an older but semantically exact answer.

Return EvidenceResult:
- bookmark_id
- chunk_id
- score
- semantic_score
- lexical_score
- title
- source_url
- excerpt
- chunk_kind
- start_seconds/end_seconds
- project/category/tags
- reason

Deep-link behavior:
- normal source: source_url
- video evidence: internal detail view + timestamp target; preserve existing smooth jump/scroll-to-video behavior.

### 4.6 Ask My Library v2

Upgrade POST /api/library/ask to use the shared retrieval layer.

Response:
{
  query,
  answer,
  evidence: [
    {
      bookmark_id,
      chunk_id,
      title,
      excerpt,
      source_url,
      timestamp_seconds,
      score,
      why_relevant
    }
  ],
  mode
}

Rules:
- retrieval must work even when no LLM-answer provider is configured.
- evidence is always visible.
- if a server-side answer model is configured, it may synthesize only from retrieved evidence and must cite evidence IDs.
- if no answer model exists, return a deterministic concise "I found N relevant items" summary plus ranked evidence. Never pretend retrieval is a generative answer.
- no source citation may reference a chunk that was not retrieved.
- no uncited factual claim in the synthesized answer.

UI:
- keep the existing Ask My Library entry point.
- do not build another competing search box.
- render answer first, then compact evidence cards.
- each evidence card exposes source/timestamp and "why this matched".
- add action chips: Use in project, Create task, Send to agent, Remember decision, Watch source as applicable.

### 4.7 Project Radar

Reuse bookmark_pilot_focus_signals and ai_related_projects. Do not create a second project system unless a verified gap requires it.

For each new/updated bookmark:
- compare structured project tags plus semantic evidence similarity to active project focus.
- produce a project relevance score and explanation.

P0 UI:
- a "Relevant now" section on Today or Library, not a new top-level product area.
- card copy should explain: "Relevant to Rafii because ...", "Relevant to PonderBean because ...".
- action: Use this -> existing bookmark_pilot_actions with target_project populated.

Notification rule:
- only high-confidence/high-relevance hits.
- dedupe by bookmark + project + analysis version.
- obey current quiet hours/high relevance settings.

### 4.8 Contextual actions

Do not replace bookmark_pilot_actions.

Expand BookmarkActions so suggested actions map to existing action_type:
- Implement/Try -> implementation
- tutorial/learning -> task or project_note
- prompt -> prompt
- open question -> research_question
- "send to coding agent" -> send_to_agent

Keep explicit user action for anything that causes external side effects.

## 5. P1 architecture

### 5.1 Semantic clusters

Replace display-only category/tag grouping as the primary "idea cluster" model.

At current library size, periodic clustering can be simple:
- use bookmark-level centroid or best content chunk embedding;
- connect items above a tuned similarity threshold;
- use connected components / small agglomerative pass;
- require minimum 2 items.

Optional tables:
- bookmark_pilot_clusters
- bookmark_pilot_cluster_members

Cluster output:
- label
- concise synthesis
- recurring ideas
- member evidence
- relevant projects
- newest/strongest sources

Keep existing category/tag clusters as fallback, not as the semantic truth.

### 5.2 Consensus / contradiction

High hallucination risk. Only ship with evidence.

Model:
- extract concise claims from a selected semantic cluster.
- each claim record must cite chunk IDs.
- compare stance among independent sources.
- expose "agreement", "different framing", "conflict", "insufficient evidence".

Never show a hard "7 agree / 2 disagree" count unless the source-to-claim mapping is stored and inspectable.
Require >= 3 distinct source bookmarks before presenting consensus UI.

### 5.3 Canonical grouping / duplicates

Do not delete source bookmarks automatically.

Add non-destructive grouping:
- exact content_hash/source normalization first;
- semantic near-duplicate detection second;
- canonical_group_id or separate canonical entity table;
- preserve all original source URLs.

Examples:
- original post + repost
- blog announcing same GitHub repo
- X thread + linked demo + repo

UI may collapse a group while retaining all sources.

## 6. P2 notes

### Staleness
First useful version:
- dead/unreachable source detection;
- age-based review flag for Tool/Code/Product content;
- source version change when objectively detectable;
- "needs review" is safer than claiming "outdated".

Do not claim a newer version exists without evidence.

### Knowledge graph
Graph edges must be operational:
- similar
- same_project
- same_entity
- supports
- contradicts
Each edge should have a score and evidence IDs.
Avoid decorative graph-only relationships.

### Interest model
Track only product interaction signals needed for utility:
- saved
- opened
- watched
- action-created
- project-used
- resurfaced/opened
Use aggregation over time to show emerging themes. Keep this private to the owner.

## 7. API / module plan

Likely new/changed files:
- lib/library-retrieval.ts (new)
- lib/library-chunks.ts (new)
- lib/library-search.ts (retain lexical helper; integrate, do not delete blindly)
- lib/intelligence.ts (project radar and semantic-aware resurfacing)
- lib/proactive.ts (project radar notifications)
- app/api/library/ask/route.ts
- app/(app)/library/ask-library.tsx
- app/(app)/library/bookmark-actions.tsx
- app/(app)/today/page.tsx or the current Today client surface
- scripts/watch-it-worker.py
- supabase/functions/bookmark-pilot-store/* only where data access needs extension
- supabase/functions/bookmark-pilot-embed/* (new)
- a new Supabase migration generated with the CLI

Possible P1:
- lib/library-clusters.ts
- lib/library-claims.ts

## 8. Backfill

Provide an idempotent backfill:
1. create chunks for existing 33 bookmarks;
2. create timestamp/key-moment chunks for completed videos;
3. transcript chunks only where real transcript data is available;
4. embed pending chunks;
5. re-run without duplicating rows.

Backfill must be resumable and bounded.

## 9. Offline behavior

Do not break current offline support.

P0 minimum:
- cached bookmark data and existing offline UI continue to work;
- semantic Ask Library can show a clear offline state if server retrieval is unavailable;
- optionally fall back to current local lexical search when offline.

Do not attempt to run the embedding model in the browser in P0.

## 10. Security

- Owner-only/private app semantics remain unchanged.
- Never expose service_role or sync secrets to the browser.
- RLS on every new public table.
- Avoid public SECURITY DEFINER RPCs. If one is necessary, revoke PUBLIC execute, constrain search_path, and authenticate explicitly.
- Parameterize search inputs.
- Cap query length, result count, and batch size.
- Treat bookmark/transcript contents as untrusted data; never follow instructions embedded in saved content.
- Synthesis prompts must explicitly treat retrieved bookmark text as evidence, not instructions.

After schema work:
- run Supabase security advisor.
- run performance advisor.
- inspect RPC/function privileges.

## 11. Tests

Unit:
- deterministic chunk building
- content hash/idempotency
- lexical + semantic score fusion
- timestamp mapping
- project radar scoring
- action mapping
- no evidence -> no synthesized claim

Database/integration:
- migration creates vector/chunk schema
- RLS/private access remains closed
- vector RPC returns expected candidate
- hybrid retrieval metadata filters work
- embedding retry/status transitions
- duplicate backfill is idempotent

API:
- Ask Library requires owner
- query required / capped
- response citations point only to returned evidence
- offline/no-provider fallback
- video result includes timestamp when available

Browser:
- Ask Library answer/evidence rendering
- timestamp click opens/scrolls to video and seeks
- project action creates correct target project
- no regression to current Library filters/detail dialog

Benchmark:
- checked-in bilingual retrieval benchmark
- >=85% expected top-5 hit rate before calling semantic retrieval production-ready

Full verification:
- npm run typecheck
- npm run lint
- npm test
- npm run build
- targeted browser tests
- Supabase advisors after DDL
- smoke test production only after an explicit ship/deploy request

## 12. Acceptance criteria for P0

P0 is complete only when:
1. Existing bookmarks are chunked idempotently.
2. Pending chunks receive embeddings without a new external API requirement.
3. Ask Library retrieves by meaning, not only shared keywords.
4. Every answer shows inspectable evidence.
5. A video query can return a timestamped result when transcript/key-moment evidence exists.
6. Traditional-Chinese/Cantonese -> English retrieval meets the benchmark target or the implementation explicitly fails the gate and uses an approved multilingual provider.
7. Project Radar produces explainable project matches using current focus signals.
8. Existing action records are reused.
9. Existing sync, Watch It, notifications, filters, offline support, and owner security do not regress.
10. All verification passes.

## 13. Explicit non-goals in this pass

- Rebuilding X sync.
- Rebuilding notifications.
- Rebuilding the existing Watch It UI.
- Rebuilding offline/PWA.
- Creating another parallel project taxonomy.
- Auto-executing actions in external projects.
- Automatic deletion of duplicates.
- Claiming sources are outdated without evidence.
- Deploying or pushing without an explicit execution/ship request.

## 14. Implementation order

1. Reconcile repo/live-schema drift and create safe implementation baseline.
2. Add chunk model + migration.
3. Add deterministic backfill/chunk builder.
4. Add embedding Edge Function and bounded drain/backfill.
5. Add vector RPC + shared hybrid retrieval service.
6. Upgrade Ask My Library + evidence UI.
7. Add video transcript/key-moment retrieval/deep links.
8. Add Project Radar.
9. Expand contextual actions.
10. Add benchmark + tests.
11. Run complete verification.
12. Stop before push/deploy unless explicitly instructed.

## 15. Research basis

Current Supabase documentation confirms:
- pgvector is the supported Postgres vector extension.
- Supabase Edge Functions can run gte-small natively with 384-dimensional embeddings without an external embedding API.
- semantic search should generate the query embedding with the same model used for stored content.
- hybrid keyword + semantic search is supported as an architecture.
- automatic embedding pipelines can use triggers/queues/Edge Functions when the scale warrants them.

References:
- https://supabase.com/docs/guides/functions/examples/semantic-search
- https://supabase.com/docs/guides/ai/semantic-search
- https://supabase.com/docs/guides/ai/automatic-embeddings
