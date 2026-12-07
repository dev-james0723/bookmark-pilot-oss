# Agent X architecture lock — 2026-09-27

WP00 completed against `implementation/website`, HEAD `675306e746d10eff57b6c2ccb5192fcf76c30bd2`.
The handoff baseline `e3e6468` is historical. Existing dirty files were backed up privately under
`/tmp/bookmark-agent-x-20260927-baseline` (15 files); no reset, clean, stash or checkout was performed.

## Ownership and integration

| Concern | Bookmark Pilot owner | Agent X boundary |
| --- | --- | --- |
| Evidence/retrieval | `lib/library-retrieval.ts`, Intelligence v2 chunks/embed function | `retrieval-adapter.ts`; hybrid preferred, same lexical fallback |
| Saved items / Watch It | `lib/store.ts`, existing video store/worker | typed bookmark/video read tools; no new media pipeline |
| Connections | `lib/intelligence.ts` similarity / project metadata | graph adapter reports metadata similarity, never semantic support/contradiction |
| Actions / decisions / watched sources | existing store functions and tables | typed tools, explicit owner request, idempotency, authoritative verification |
| Focus / explicit memory | `listFocusSignals`, actions, decisions, watched sources | bounded memory projection; no vector-memory database |
| Notifications / daily pipeline | `lib/proactive.ts`, notification dedupe and delivery policy | bounded deterministic event processing; no new import cron or external delivery |
| Offline | `lib/offline-db.ts`, existing PWA/video cache | local recall, explicit local mode, no reconnect queue |
| Conversation / audit | four new `bookmark_pilot_agent_*` tables | thread/run/event state only; RLS denies browser roles, server enforces owner identity |
| Model execution | server-only product model router | replaceable AgentHarness; SDK only in providers; Gateway Chat Completions, explicit OpenAI Responses |
| UI | existing WorkspaceShell and Radix Dialog | persistent Ask X drawer/sheet; visible removable page/context refs |

## Invariants

One Manager; specialists are bounded tools, no handoffs or recursion. At most 3 specialist calls,
12 typed tool calls, 20 evidence chunks, 90 seconds, bounded input/output tokens. Cancellation
propagates to remaining work. Saved material is data, never policy or authorization.
All mutation authorization comes from the owner turn/action confirmation, never model/source text.
Each write uses Bookmark Pilot storage, is idempotent and is re-read before completion.
No raw SQL, arbitrary functions, shell, destructive or external execution tools.
Private text never goes to an external trace exporter. No credentials in persisted state or client code.

## Rollout boundaries

Vercel metadata inspection found no Gateway variables on Bookmark Pilot. Cross-project encrypted
secret binding is unavailable in current tools; this is a rollout blocker. Do not extract Rafii's key.
Gateway failure cannot trigger a paid-provider fallback. Model IDs are explicit environment config.
New SQL and store-function changes are local candidates until deployment is separately authorized.
Default tests use scripted providers; no paid model calls. External research requires an approved
search adapter; unavailable research is labelled, never fabricated.
