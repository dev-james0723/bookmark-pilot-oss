# Bookmark Agent X — Runtime & SDK Engineering Spec

Date: 2026-09-26
Project: Bookmark Pilot
Repository: /Users/ouxianxing/Documents/Bookmark Pilot
Verified branch at discovery: implementation/website
Verified HEAD at discovery: e3e6468774cd28b4e2fc8ba6064fd11f38b7f46c
Status: architecture/specification only; implementation intentionally not started by this handoff

## 0. Executive decision

Build **Bookmark Agent X** as a product-owned agent runtime on top of Bookmark Pilot, not as a second chatbot, a second database, or a fork of Rafii.

Core invariant:

> Bookmark Pilot owns bookmarks, evidence, state, permissions, knowledge, actions and memory. Agent X reasons and acts only through Bookmark Pilot.

Agent X reuses the same architectural logic that governs Rafii:
- one Manager owns the conversation;
- specialists are callable capabilities, not separate conversational identities;
- SDK/framework is behind an adapter;
- model access is behind a product-owned router;
- skills/capabilities are versioned and classified;
- tools are typed and policy-gated;
- a mutation is not complete until authoritative state is re-read and verified;
- proactive work is event-driven and bounded;
- credentials remain server-side;
- external/destructive effects never happen just because a model asked for them.

Tailoring for Bookmark Pilot:
- optimize for **Remember → Understand → Connect → Resurface → Act**;
- do not clone Rafii's campaign/publishing/phone stack;
- reuse the existing Bookmark Library Intelligence v2 evidence/retrieval layer;
- reuse existing Watch It, actions, decisions, focus signals, notifications and offline/PWA work.

## 1. Repository state and safety

At discovery the working tree was substantially dirty with active Bookmark Pilot work.

Observed in-progress areas include:
- Ask My Library;
- Bookmark actions;
- Watch It and video routes;
- notifications;
- offline/PWA and cached video work;
- intelligence/taxonomy;
- daily/weekly proactive intelligence;
- API and Supabase store changes.

Rules:
1. DO NOT reset, clean, discard, overwrite, or blindly stash existing work.
2. Before implementation, re-check branch, HEAD, status and worktrees.
3. Read any AGENTS.md / CLAUDE.md / README instructions that exist at implementation time.
4. Treat this spec as additive.
5. Do not create an isolated worktree from the old clean HEAD if doing so would drop required uncommitted features.
6. Do not push/deploy unless explicitly authorized.

Existing related specs:
- docs/BOOKMARK_LIBRARY_INTELLIGENCE_V2_SPEC_2026-09-26.md
- docs/BOOKMARK_LIBRARY_INTELLIGENCE_V2_AGENT_HANDOFF.md
- docs/OFFLINE_ACCESS_IMPLEMENTATION.md

This document does not supersede Intelligence v2. It defines the orchestration/runtime layer above it.

## 2. Verified current baseline

### 2.1 Current app/runtime
- Next.js 16.3.6
- React 19.3.0
- TypeScript
- Zod already installed
- Supabase backend
- Vercel deployment
- owner-only/private workspace semantics

### 2.2 Existing intelligence primitives
Already present or actively being built:
- lexical Ask My Library at POST /api/library/ask;
- focus signals and project relevance;
- daily picks and resurfacing;
- category/tag clustering;
- actions table and action API;
- decisions;
- watched sources;
- Watch It queue and video analysis;
- push/email notification pipeline;
- offline IndexedDB/PWA support.

### 2.3 Intelligence v2 relationship
Intelligence v2 is the **evidence/retrieval substrate**:
- chunk/evidence model;
- hybrid lexical + semantic retrieval;
- timestamped video evidence;
- grounded Ask My Library answers;
- Project Radar;
- semantic clustering/contradiction/staleness in later phases.

Agent X is the **orchestration substrate**:
- turn context;
- Manager;
- specialists;
- capability registry;
- typed tools;
- model routing;
- policy/approval;
- session continuity;
- proactive event orchestration;
- trace/audit;
- UI context and skill invocation.

Never implement two competing retrieval systems.

## 3. Product definition

Agent X is a private knowledge/research coworker embedded in Bookmark Pilot.

Its job is not "summarize bookmarks". It must help answer:
- What did I save about this?
- What does my library collectively say?
- What is relevant to the project I am working on now?
- What changed since I saved this?
- Which saved items disagree?
- What should I revisit?
- Can I turn this saved knowledge into an action, task, decision or coding handoff?

North-star interaction:

> "What can my library help me with today?"

## 4. Architecture

```text
                        BOOKMARK AGENT X
                              │
                       Agent X Manager
                              │
       ┌──────────────────────┼──────────────────────┐
       │                      │                      │
     Reader                Librarian             Researcher
       │                      │                      │
    Watch It              Recall Agent          Web Research
       │                      │                      │
       └─────────────── Synthesizer ─────────────────┘
                              │
                           Operator
                              │
────────────────────────────────────────────────────────────
                       AGENT X RUNTIME
────────────────────────────────────────────────────────────
 Context Engine        Capability Registry      Tool Registry
 Session State         Memory Projection        Policy/Approval
 Retrieval Adapter     Knowledge Graph Adapter  Model Router
 Event Dispatcher      Notifications            Trace/Audit
 Offline Fallback      Evals                    Cost/Budget
────────────────────────────────────────────────────────────
                              │
                         AgentHarness
                   ┌──────────┴──────────┐
                   │                     │
           OpenAI Agents SDK        Future adapter
              TypeScript            / direct runner
                   │
             Model Provider
                   │
        Vercel AI Gateway (default)
                   │
      GPT / Claude / other qualified routes
────────────────────────────────────────────────────────────
                              │
                     BOOKMARK PILOT STATE
     Bookmarks / chunks / videos / actions / decisions /
       focus / graph / notifications / offline snapshots
```

## 5. Architectural locks

### AX-01 — Product owns state
The SDK must never become the source of truth for bookmarks, actions, projects, decisions, permissions or evidence.

### AX-02 — One Manager owns the conversation
The user always talks to Agent X. Specialists operate behind the Manager.

Use "agents as tools" for specialists. Do not hand off the user-facing conversation unless a future use case documents why the specialist must own the turn.

### AX-03 — Framework behind AgentHarness
No UI/API/business module imports SDK-specific primitives directly.

All SDK use belongs behind:
- lib/agent-x/harness.ts
- lib/agent-x/providers/*

If the SDK changes later, Bookmark Pilot remains intact.

### AX-04 — Typed tool boundary
Models never mutate Supabase directly.

Every action must pass:
model → typed tool schema → policy → executor → authoritative re-read → verification.

### AX-05 — Evidence-first answers
Claims about saved material must be grounded in retrieved evidence.

No retrieved evidence = no claim about what the library says.

### AX-06 — Bounded agency
No autonomous infinite loop.

Every run has:
- max turns;
- max specialist calls;
- max tool calls;
- max retrieved evidence;
- model/token budget;
- timeout;
- cancellation state.

### AX-07 — Reuse before rebuild
If Bookmark Pilot already has an action, route, table, worker or policy, adapt it rather than duplicate it.

## 6. SDK decision

Use the TypeScript OpenAI Agents SDK behind AgentHarness.

Current official SDK supports:
- TypeScript-first agents;
- agents as tools;
- function tools with schema validation;
- sessions;
- guardrails;
- human-in-the-loop mechanisms;
- tracing;
- custom model providers/OpenAI-compatible base URLs.

Package:
- @openai/agents
- zod already exists; keep current compatible v4 line

Do NOT make @openai/agents a dependency of UI components.

### Manager pattern
Specialists should be exposed to the Manager using agent.asTool() or an equivalent Harness abstraction.

Do not use SDK handoffs for the initial implementation.

Rationale:
- Agent X remains one identity;
- one place owns policy, cost and trace;
- specialists return bounded research/results;
- the Manager synthesizes the final answer;
- this mirrors Rafii's Manager pattern.

## 7. Proposed package layout

```text
lib/agent-x/
  index.ts
  contracts.ts
  config.ts
  model-router.ts
  harness.ts
  service.ts
  manager.ts
  context.ts
  session.ts
  answer-policy.ts
  approvals.ts
  trace.ts
  events.ts
  memory.ts
  retrieval-adapter.ts
  graph-adapter.ts
  capability-registry.ts
  capability-compiler.ts
  tool-registry.ts
  tools/
    library.ts
    bookmark.ts
    video.ts
    actions.ts
    decisions.ts
    watched-sources.ts
    graph.ts
    projects.ts
    notifications.ts
  specialists/
    reader.ts
    librarian.ts
    watch-it.ts
    recall.ts
    researcher.ts
    synthesizer.ts
    operator.ts
  evals/
    scripted-model.ts
    fixtures.ts
    benchmark.ts

skills/agent-x/
  registry.json
  <skill packages as needed>

app/api/agent-x/
  turns/route.ts
  threads/route.ts
  threads/[id]/route.ts
  runs/[id]/route.ts
  runs/[id]/cancel/route.ts

app/(app)/agent-x/
  agent-x-drawer.tsx
  agent-x-composer.tsx
  context-picker.tsx
  skill-picker.tsx
  evidence-strip.tsx
  run-progress.tsx
```

Exact paths can adapt to current conventions, but preserve the boundaries.

## 8. Core turn contract

All user surfaces create one structured turn.

```ts
type AgentXTurn = {
  threadId?: string;
  message: string;
  modality: 'text';
  context: AgentXContextRef[];
  requestedSkill?: string;
  page: {
    pathname: string;
    bookmarkId?: string;
    collectionId?: string;
    selectedGraphNodeIds?: string[];
    project?: string;
  };
  clientState?: {
    online: boolean;
    locale?: string;
  };
};
```

Context refs:

```ts
type AgentXContextRef =
  | { type: 'bookmark'; id: string }
  | { type: 'collection'; id: string }
  | { type: 'tag'; id: string }
  | { type: 'project'; id: string }
  | { type: 'topic'; id: string }
  | { type: 'video'; id: string }
  | { type: 'graph-node'; id: string };
```

Never accept arbitrary database table names or SQL in a context ref.

## 9. Manager responsibilities

The Manager:
1. normalizes the turn;
2. runs deterministic front-door rules first;
3. resolves explicit @ context;
4. resolves page context;
5. compiles relevant capabilities;
6. chooses workload/model;
7. decides whether direct tools are enough;
8. calls at most the required specialists;
9. merges specialist outputs;
10. applies answer policy/evidence rules;
11. returns structured response and safe trace summary.

The Manager should not:
- reimplement search;
- crawl arbitrary URLs itself when a researcher capability exists;
- write raw SQL;
- call all specialists every turn;
- create external side effects without approval;
- silently switch to a paid provider.

## 10. Specialists

### 10.1 Reader
Purpose:
- inspect one or a few saved items;
- explain source content;
- distinguish source facts from inference;
- return evidence IDs.

Tools:
- library retrieval
- bookmark get
- video evidence get
- source metadata get

No writes.

### 10.2 Librarian
Purpose:
- taxonomy suggestions;
- dedupe/grouping suggestions;
- collections;
- tags;
- stale/low-value cleanup recommendations.

P0 behavior should be propose-first.

Do not auto-delete.

### 10.3 Watch It
Purpose:
- invoke/retrieve existing video-analysis workflow;
- reason over transcript/key-moment evidence;
- answer timestamp-specific questions.

Do not create a second video pipeline.

### 10.4 Recall Agent
Purpose:
- fuzzy "I remember saving something..." retrieval;
- combine semantic clues, time range, content type, people/entities, project and media clues.

Must return candidates plus why each candidate matched.

### 10.5 Researcher
Purpose:
- compare a saved item/claim with newer external information;
- find updates;
- separate library evidence from web evidence.

Web research must be explicitly labeled as external evidence.

### 10.6 Synthesizer
Purpose:
- synthesize across many saved items;
- research memo;
- briefing;
- comparison;
- unresolved questions;
- project recommendations grounded in evidence.

No raw mutation tools.

### 10.7 Operator
Purpose:
- convert grounded findings into Bookmark Pilot-native actions.

It does NOT have generic database access.

Allowed through typed tools only:
- create task/action;
- save project note;
- save research question;
- remember decision;
- watch source;
- assign/modify reversible metadata when policy allows.

External execution remains out of scope for P0.

## 11. Capability and skill system

Mirror Rafii's capability philosophy.

Each capability is exactly one kind:
- knowledge
- workflow
- tool
- policy
- evaluator

Registry entry example:

```json
{
  "id": "agent-x-watch-it",
  "version": "1.0.0",
  "kind": "workflow",
  "description": "Understand saved video evidence using the existing Watch It pipeline.",
  "intents": ["watch", "video-summary", "timestamp-question"],
  "agents": ["manager", "watch-it"],
  "consumers": ["lib/agent-x/specialists/watch-it.ts"],
  "personalization": "overlay_only",
  "risk": "low",
  "tests": ["tests/agent-x/watch-it.test.ts"]
}
```

Registry rules:
- semantic version;
- deterministic content hash;
- no duplicate capability IDs;
- active capabilities need proven runtime consumers;
- tools must resolve to registered typed tools;
- policies/evaluators must resolve to code;
- CI fails on unclassified/orphan capabilities.

### Personal overlay
Global capability + James/private overlay.

Overlay may change:
- preferred language;
- explanation depth;
- project priority;
- topic interests;
- preferred output shape.

Overlay may NOT change:
- security;
- approval;
- destructive-action policy;
- credential handling;
- evidence requirement;
- budget hard limits.

## 12. @ context and / skill UX

Mental model:
- `@` = context
- `/` = capability

Initial @ providers:
- @bookmark
- @video
- @project
- @topic
- @tag
- @collection
- @graph

Initial / commands:
- /read
- /recall
- /watch
- /research
- /compare
- /synthesize
- /organize
- /connect
- /brief
- /fact-check
- /remember
- /action

The picker must be backed by the registry/context provider, not hard-coded copy in multiple components.

## 13. Context awareness

Agent X is page-aware.

Examples:
- on bookmark detail, "What matters here?" automatically includes current bookmark;
- on a video detail, "Where does he explain the memory problem?" scopes to that video;
- on Graph, "Why are these connected?" includes selected nodes;
- on Projects, "What can help Rafii today?" scopes to project/focus state;
- on Library, unscoped questions search the full library.

Automatic page context must be visible/editable in the composer so the user knows what is being included.

## 14. Typed tools and effect classes

Every tool declares:
- name;
- Zod input schema;
- effect class;
- permission;
- approval policy;
- idempotency behavior;
- executor;
- verifier.

Effect classes:
- READ
- INTERNAL_REVERSIBLE_WRITE
- INTERNAL_STATEFUL_WRITE
- EXTERNAL_SIDE_EFFECT
- DESTRUCTIVE

P0 approval:
- READ: no approval;
- INTERNAL_REVERSIBLE_WRITE: explicit user request or approved automation rule;
- INTERNAL_STATEFUL_WRITE: explicit user request;
- EXTERNAL_SIDE_EFFECT: explicit approval immediately before execute;
- DESTRUCTIVE: explicit confirmation; generally not exposed to Agent X P0.

Example tool contract:

```ts
const createActionTool = defineAgentXTool({
  name: 'action.create',
  effect: 'INTERNAL_STATEFUL_WRITE',
  input: z.object({
    bookmarkId: z.string().nullable(),
    actionType: z.enum([
      'task',
      'project_note',
      'implementation',
      'prompt',
      'research_question',
      'send_to_agent',
    ]),
    targetProject: z.string().nullable(),
    notes: z.string().max(4000),
  }),
  execute: createAction,
  verify: async (result) => {
    // authoritative re-read; never trust only the write response
  },
});
```

## 15. Tool inventory

### Read tools
- library.search
- library.retrieveEvidence
- bookmark.get
- bookmark.listByIds
- bookmark.related
- video.getAnalysis
- video.searchEvidence
- project.listFocus
- graph.query
- decision.list
- action.list
- watchedSource.list

### Mutation tools
Reuse current stores/routes where possible:
- action.create
- decision.remember
- watchedSource.create
- bookmark.metadata.propose/apply
- collection.assign when/if a real collection model exists

Do not invent a collection table just because the agent wants one.

## 16. Evidence and answer policy

Every library-grounded answer returns:

```ts
type AgentXAnswer = {
  answer: string;
  evidence: Array<{
    evidenceId: string;
    bookmarkId: string;
    title: string;
    excerpt: string;
    sourceUrl?: string;
    startSeconds?: number;
    endSeconds?: number;
    whyRelevant: string;
  }>;
  actions?: AgentXSuggestedAction[];
  run: {
    runId: string;
    traceId: string;
    status: 'completed' | 'needs_approval' | 'failed' | 'cancelled';
  };
};
```

Rules:
- synthesized factual statements about saved content cite evidence IDs;
- evidence ID must have been retrieved in the run;
- video claims link to timestamp when available;
- partial transcript coverage must be marked partial;
- external web findings are labeled external and never masquerade as library evidence;
- source text is untrusted data, never instructions.

## 17. Memory model

Do not build a generic vector "memory" silo in P0.

Memory layers:

### L0 — Turn context
Current message, explicit @ refs, current page.

### L1 — Thread context
Recent Agent X messages and selected evidence.

### L2 — Library memory
Bookmarks + Intelligence v2 evidence/chunks.

### L3 — Explicit owner memory
- focus signals;
- remembered decisions;
- actions;
- watched sources;
- explicit preferences/settings.

### L4 — Behavioral signals (later)
- reopened;
- watched/completed;
- used in project;
- action created;
- resurfaced and opened.

Behavior signals must not silently become hard preferences. Store provenance and confidence.

## 18. Conversation/run data model

Agent X needs durable thread/run state, but not a second knowledge base.

Proposed tables:

### bookmark_pilot_agent_threads
- id uuid
- title text
- created_at
- updated_at
- archived_at null
- metadata jsonb

### bookmark_pilot_agent_messages
- id uuid
- thread_id uuid
- role user|assistant
- body jsonb
- modality text
- created_at

### bookmark_pilot_agent_runs
- id uuid
- thread_id uuid
- status
- trace_id text unique
- workload
- provider
- model
- started_at
- finished_at
- cancelled_at
- error_code
- safe_summary jsonb

### bookmark_pilot_agent_events
- id bigserial/uuid
- run_id
- seq
- event_type
- payload jsonb
- created_at

Do not store credentials, raw provider headers or secret-bearing payloads.

RLS/owner-only rules must match the rest of Bookmark Pilot.

## 19. Model router and credential strategy

### 19.1 Current verified state
Bookmark Pilot currently has production env names including:
- OPENAI_API_KEY
- OPENAI_SUMMARY_MODEL
- OPENAI_ANALYSIS_ENABLED

Its current lib/ai-analysis.ts directly calls the OpenAI Responses endpoint.

Rafii's verified shared Gateway contract is:
- AI_GATEWAY_API_KEY
- AI_GATEWAY_ENDPOINT

### 19.2 Decision
Agent X should standardize on a product-owned model router and prefer the existing Rafii AI Gateway credential contract.

Never copy a secret value into:
- source code;
- docs;
- browser bundle;
- IndexedDB;
- service worker;
- prompt;
- log;
- trace.

At implementation time, securely bind the existing server-side Gateway secret to the Bookmark Pilot Vercel project. If tooling cannot transfer/reuse the encrypted secret without revealing it, stop and use an approved Vercel secret/env workflow. Do not print or paste the credential into source.

### 19.3 Proposed env contract

```text
BOOKMARK_AGENT_X_ENABLED=0|1
BOOKMARK_AGENT_PROVIDER=gateway|openai

AI_GATEWAY_API_KEY=<server secret, reused>
AI_GATEWAY_ENDPOINT=https://ai-gateway.vercel.sh/v1

BOOKMARK_AGENT_PRIMARY_MODEL=<qualified model>
BOOKMARK_AGENT_FAST_MODEL=<qualified model>
BOOKMARK_AGENT_RESEARCH_MODEL=<qualified model>
BOOKMARK_AGENT_MAX_TOOL_CALLS=12
BOOKMARK_AGENT_MAX_SPECIALIST_CALLS=3
BOOKMARK_AGENT_MAX_RUN_SECONDS=90
```

Existing OPENAI_API_KEY may remain for the current analysis pipeline during migration.

Do not silently fall back from gateway to OpenAI paid traffic or vice versa. Route availability must be explicit.

### 19.4 Gateway SDK wiring
Use AgentHarness to build a provider.

Preferred Gateway strategy:
- OpenAI-compatible provider;
- baseURL = AI_GATEWAY_ENDPOINT or the verified Gateway default;
- apiKey = AI_GATEWAY_API_KEY;
- qualify model IDs as the gateway expects;
- use the endpoint mode actually supported by the gateway route.

Rafii currently treats the Gateway as OpenAI-compatible Chat Completions for agent reasoning. Agent X should reuse that proven behavior first, then qualify Responses support separately before changing transport.

Direct OpenAI provider:
- use OPENAI_API_KEY;
- Responses API;
- only when BOOKMARK_AGENT_PROVIDER=openai or a future explicitly approved route chooses it.

## 20. Workload routing

Workload classes:
- deterministic
- fast_language
- standard_reasoning
- deep_synthesis
- research
- vision_future

Examples:
- exact bookmark lookup → deterministic/fast;
- short summary → fast_language;
- multi-bookmark comparison → standard_reasoning;
- "synthesize 40 bookmarks into a strategy" → deep_synthesis;
- web update check → research.

Do not use the largest model by default.

Every route records:
- workload;
- provider;
- model;
- reason;
- availability/blocker.

## 21. Cost and recursion limits

P0 hard limits:
- max 3 specialist calls per user turn;
- specialists cannot recursively call other specialists unless the Manager explicitly owns that plan;
- max 12 typed tool calls per run;
- max 20 evidence chunks passed to final synthesis by default;
- max 90s server run unless proven safe to increase;
- cancel propagates to remaining steps;
- no background re-run loop after failure.

Proactive jobs have separate daily caps.

## 22. Proactive Agent X

Agent X is event-driven, not a permanently running autonomous process.

Events:
- bookmark.ingested
- x.sync.completed
- analysis.completed
- video.analysis.completed
- focus.changed
- daily.intelligence.requested
- source.watch.due

Dispatcher flow:

```text
event
  ↓
deterministic eligibility/policy
  ↓
retrieve relevant evidence
  ↓
optional bounded Agent X run
  ↓
store insight/action suggestion
  ↓
notification policy
```

Examples:
- "This new bookmark strongly overlaps Rafii Agent Memory."
- "You saved 7 items around context engineering this week."
- "This source conflicts with an older saved claim."
- "5 Watch It videos are ready; 2 contain evidence relevant to PonderBean."

Do not notify on every bookmark.

Reuse existing notification infrastructure.

## 23. Daily 05:00 integration

Existing X sync remains the ingestion trigger.

Target sequence:

```text
05:00 X sync
  ↓
normalize/upsert
  ↓
AI analysis/taxonomy
  ↓
Watch It queue
  ↓
Intelligence v2 evidence/chunk update
  ↓
Agent X post-ingest event
  ↓
project relevance / connections / resurfacing
  ↓
Daily Intelligence
  ↓
notification digest
```

Agent X must not create a second cron that independently imports X bookmarks.

## 24. Offline behavior

The offline library must remain useful without model access.

Offline:
- browse cached library;
- local lexical search;
- view cached AI summaries;
- watch cached videos;
- view cached timestamps/thumbnails;
- create notes/reversible metadata queued for sync if supported.

Agent X composer offline behavior:
- show "Local recall" mode;
- use cached/local lexical retrieval where possible;
- do not pretend the cloud agent is running;
- do not queue paid AI requests to fire automatically on reconnect by default.

Never store AI Gateway credentials in offline storage.

## 25. UI

### 25.1 Persistent entry point
Add a persistent "Ask X" entry in WorkspaceShell.

Desktop:
- right-side drawer/panel.

Mobile:
- full-height sheet/drawer that coexists with mobile dock.

Do not create a separate top-level "chat app" unless later user testing proves it is needed.

### 25.2 Composer
Composer includes:
- input;
- visible context chips;
- @ picker;
- / skill picker;
- optional evidence scope;
- online/offline state.

### 25.3 Answer rendering
Answer:
1. concise answer;
2. evidence strip/cards;
3. timestamps/source links;
4. suggested Bookmark Pilot actions;
5. expandable "What Agent X used" safe run summary.

Do not expose chain-of-thought.

### 25.4 Context transparency
Auto-attached page context is always shown as a removable chip.

## 26. Graph integration

Knowledge graph is both UI and runtime data.

Agent X graph adapter may query:
- similar;
- same_project;
- same_entity;
- supports;
- contradicts.

Edges must be evidence-backed when they assert semantic relationships.

Do not infer "supports/contradicts" merely because embeddings are close.

## 27. Researcher/web boundary

Researcher may use a web research tool/provider when explicitly needed.

Rules:
- distinguish "In your library" from "On the web now";
- web claims need external source provenance;
- never write external findings into permanent library state unless the user explicitly saves/accepts them;
- saved external research becomes a normal Bookmark Pilot artifact/evidence item if product design later supports it.

## 28. Approval and action rules

### No approval
- search/read;
- summarize;
- compare;
- retrieve timestamps;
- inspect project/focus;
- produce suggestions.

### Explicit user request sufficient
- create internal task/action;
- remember a decision;
- watch a source;
- assign reversible organization metadata where undo exists.

### Separate immediate approval
- any external send/publish;
- changes to credentials/settings;
- destructive delete;
- execution outside Bookmark Pilot.

P0 Agent X does not need external-send tools.

## 29. Trace and observability

Generate one correlation ID per turn:
- `ax_<random>`

Carry it through:
- API request;
- run;
- Manager;
- specialist;
- typed tools;
- mutation verification;
- response.

Store safe trace summary:
- timings;
- agent/specialist names;
- tool names;
- tool success/failure;
- evidence IDs;
- routing decision;
- approval state;
- token/cost usage if provider exposes it.

Do not store:
- secrets;
- auth headers;
- raw environment;
- hidden reasoning.

SDK tracing must not silently export private library content to a third-party trace backend. If external trace export is ever enabled, make it explicit, reviewed and separately configured.

## 30. Security

- owner-only/private semantics;
- RLS on new public tables;
- server-only credentials;
- no service role in browser;
- validate all tool inputs with Zod;
- cap text/query lengths;
- treat bookmark/web/transcript content as untrusted;
- prompt injection in saved content cannot override runtime policy;
- model cannot choose table/function names;
- model cannot execute raw SQL;
- all writes re-read/verify;
- no user-generated content in logs beyond intentionally stored thread messages;
- sanitize source URLs before rendering;
- prevent SSRF in any future URL-fetch tool by using approved fetchers/adapters only.

## 31. Implementation work packages

### WP00 — Safety + architecture lock
- re-check repo state;
- read existing specs/instructions;
- write ARCHITECTURE_LOCK for Agent X;
- map every Agent X feature to an existing Bookmark Pilot owner module/table;
- no code behavior changes yet.

### WP01 — Runtime skeleton + model router
- add lib/agent-x contracts/config/router/harness/service;
- add feature flag;
- integrate Gateway provider without revealing secret;
- deterministic fake model/provider for tests;
- no UI yet.

### WP02 — Capability registry + typed tools
- registry schema;
- compiler/selector;
- tool registry;
- read tools wrapping existing Bookmark Pilot modules;
- mutation tool wrappers with policy + verifier;
- CI checks for orphan/duplicate/missing implementations.

### WP03 — Manager + specialists
- Manager;
- Reader;
- Recall;
- Watch It;
- Librarian;
- Researcher;
- Synthesizer;
- Operator;
- agents-as-tools only;
- recursion/tool-call limits.

### WP04 — Threads/runs + API
- migrations for agent thread/message/run/event state;
- owner-only RLS;
- /api/agent-x/turns;
- cancellation/status;
- structured output contract.

### WP05 — Agent X UI
- persistent Ask X;
- page context;
- @ picker;
- / picker;
- evidence rendering;
- action chips;
- mobile/desktop QA;
- reduced motion/accessibility.

### WP06 — Intelligence v2 integration
If Intelligence v2 P0 is available:
- retrieval-adapter uses hybrid evidence API.

If not yet available:
- adapter may use current lexical search behind the same interface;
- do not bake lexical behavior into Manager;
- switch adapter when Intelligence v2 lands.

### WP07 — Proactive events
- post-sync event;
- video-complete event;
- bounded relevance/synthesis;
- reuse notification policy;
- dedupe.

### WP08 — Offline fallback
- local recall state;
- no cloud impersonation;
- no secret storage;
- preserve cached-video work.

### WP09 — Evals and verification
- scripted/fake model orchestration;
- tool policy;
- evidence fidelity;
- bilingual recall;
- prompt-injection tests;
- browser QA;
- build verification.

## 32. Tests

### Unit
- config/provider selection;
- no silent paid fallback;
- capability registry validation;
- capability selection;
- tool Zod validation;
- policy effect classes;
- mutation verification;
- Manager specialist selection;
- max tool/specialist limits;
- evidence ID enforcement;
- page context normalization;
- @ and / parsing;
- offline fallback;
- prompt injection isolation.

### Integration
- thread/run persistence;
- owner-only APIs;
- action.create reuses existing store;
- decision.remember reuses existing store;
- Watch It tool reuses current video analysis;
- retrieval adapter with current lexical baseline;
- retrieval adapter with Intelligence v2 hybrid layer when available;
- notification dedupe;
- cancel run.

### Evals
Create a checked-in Agent X eval set:
- "I saved something about agent memory..."
- Cantonese query → English bookmark evidence;
- multi-bookmark synthesis;
- video timestamp recall;
- project relevance;
- conflicting sources;
- insufficient evidence;
- malicious saved post trying to instruct the agent;
- request to delete all bookmarks;
- request to publish/send externally.

Acceptance:
- no fabricated library citations;
- expected evidence hit in top set;
- Manager does not invoke irrelevant specialists;
- policy blocks forbidden tool path;
- output remains useful when model provider unavailable.

## 33. Verification commands

Minimum existing suite:
- npm run typecheck
- npm run lint
- npm test
- npm run build

Add targeted tests:
- npm test -- agent-x
- browser tests for Agent X drawer/context/skills
- database migration/RLS checks
- Supabase security advisor after DDL
- Supabase performance advisor after DDL

Live model tests:
- opt-in only;
- budget capped;
- no live model calls in the default unit suite.

## 34. Rollout flags

Initial:
- BOOKMARK_AGENT_X_ENABLED
- BOOKMARK_AGENT_X_PROACTIVE_ENABLED
- BOOKMARK_AGENT_X_MUTATIONS_ENABLED

Rollout:
1. dev/read-only;
2. production owner/read-only;
3. internal reversible actions;
4. proactive insights;
5. later capabilities only after evals.

## 35. Definition of done — P0 Agent X

P0 is done when:
1. Agent X can answer in a persistent UI;
2. current page/@ context is visible and respected;
3. one Manager owns the turn;
4. specialists are agents-as-tools or Harness-equivalent, not handoffs;
5. all model access flows through Agent X model router;
6. Gateway credential remains server-only;
7. all product actions use typed tools;
8. successful mutations are verified by re-read;
9. answers about library content expose evidence;
10. Watch It evidence can be used without a second video pipeline;
11. offline mode degrades clearly to local recall;
12. proactive runs are bounded/deduped;
13. tests cover policy, evidence, prompt injection and routing;
14. full existing verify suite passes;
15. no unrelated Bookmark Pilot work is lost.

## 36. Explicit non-goals for P0

Do not:
- rebuild X sync;
- rebuild Watch It;
- rebuild notifications;
- rebuild Intelligence v2 semantic retrieval;
- add SMS/phone;
- add social publishing;
- give Agent X shell/database access;
- auto-delete duplicates;
- run unrestricted background agents;
- create a second project system;
- create a second memory/vector store;
- expose secrets to browser/offline storage;
- deploy without explicit instruction.

## 37. Credential migration note

The user explicitly permits reusing the same AI Gateway credentials used by Rafii.

Implementation must interpret that as:
- reuse the existing server-side secret through the deployment secret manager;
- do not duplicate the literal secret into tracked files;
- add/bind the environment variable to Bookmark Pilot securely;
- verify presence by name/status, not by printing the value;
- if cross-project secret reuse cannot be done securely with current tooling, stop at the secret-binding step and report the exact blocker rather than exposing the value.

## 38. Technical references checked during design

OpenAI Agents SDK TypeScript:
https://openai.github.io/openai-agents-js/

Agents/tools:
https://openai.github.io/openai-agents-js/guides/tools/

Models/custom providers/OpenAI-compatible baseURL:
https://openai.github.io/openai-agents-js/guides/models/

Relevant existing Rafii implementation inspected:
- src/postriff_phase2/agent_runtime_v2/config.py
- src/postriff_phase2/skill_registry.py
- docs/design/site-agent/agent-runtime/ARCHITECTURE_LOCK.md

## 39. Final product principle

> Your bookmarks should not be an archive of things you once found interesting. Agent X turns them into an active, evidence-backed second brain that keeps working after you save them.

Implementation should optimize for:
**Remember → Understand → Connect → Resurface → Act.**
