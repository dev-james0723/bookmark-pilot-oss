# Agent X server environment and rollout

The owner authorized production deployment and Vercel OIDC authentication on 2026-09-27,
including up to three live checks capped at US$1 total. The original Rafii project-sensitive
Gateway key remains unbound and was never extracted or copied. Agent X can instead use the
already-enabled Vercel project OIDC identity through its server-only SDK adapter.

| Variable | Behavior |
| --- | --- |
| `BOOKMARK_AGENT_X_ENABLED=1` | Permit cloud reasoning; absent/0 means retrieval only |
| `BOOKMARK_AGENT_PROVIDER=gateway` | Default; `openai` must be explicitly selected |
| `BOOKMARK_AGENT_GATEWAY_AUTH` | `api-key` by default; explicitly select `oidc` for Vercel request-scoped authentication |
| `AI_GATEWAY_API_KEY` | Required only in `api-key` mode; never a fallback from OIDC |
| `AI_GATEWAY_ENDPOINT` | OpenAI-compatible HTTPS base URL; default `https://ai-gateway.vercel.sh/v1` |
| `BOOKMARK_AGENT_PRIMARY_MODEL` | Explicit qualified Gateway provider/model ID |
| `BOOKMARK_AGENT_FAST_MODEL` | Explicit focused reading/recall model |
| `BOOKMARK_AGENT_RESEARCH_MODEL` | Explicit research model; external search adapter still required |
| `BOOKMARK_AGENT_MAX_TOOL_CALLS` | Ceiling 12 |
| `BOOKMARK_AGENT_MAX_SPECIALIST_CALLS` | Ceiling 3 |
| `BOOKMARK_AGENT_MAX_RUN_SECONDS` | Ceiling 90 |
| `BOOKMARK_AGENT_X_MUTATIONS_ENABLED=1` | Permit explicit owner-requested native writes |
| `BOOKMARK_AGENT_X_PROACTIVE_ENABLED=1` | Deterministic, evidence-backed daily resurface suggestions |

Existing `OPENAI_API_KEY`, `OPENAI_SUMMARY_MODEL`, and `OPENAI_ANALYSIS_ENABLED` retain their
legacy analysis meaning. Agent X never switches to them after a Gateway failure.

The authorized rollout uses `BOOKMARK_AGENT_X_ENABLED=1`, `BOOKMARK_AGENT_PROVIDER=gateway`,
`BOOKMARK_AGENT_GATEWAY_AUTH=oidc`, with primary/fast/research models explicitly set to
`openai/gpt-4.1-mini`. The existing mutation/proactive flags remain enabled.
OIDC is restricted to `https://ai-gateway.vercel.sh/v1`; a custom endpoint fails closed.
The adapter obtains the current token on each model step with `@vercel/oidc`, never storing
it in messages, prompts, traces, browser storage or SDK external tracing. Token resolution
and transport failures never switch to static credentials or direct OpenAI.

The [Gateway model catalog](https://ai-gateway.vercel.sh/v1/models) verified the selected
non-reasoning Chat Completions model at US$0.40/M input and US$1.60/M output tokens.
With the existing 48,000-token reservation and 1,400 output-token ceiling per step,
three validation runs fit conservatively below US$0.20 (no automatic retries).
Live checks are explicitly opt-in; default tests use fixture HTTP/scripted models.
This authentication repair adds no migrations and changes no Supabase functions or RLS.
See the Gateway repair receipt for observed deployment, test and live-run results.
Authentication mode is recorded in the existing safe route reason so answers remain compatible
with the private store's strict contract. No default test makes paid model calls. See [release verification](AGENT_X_RELEASE_2026-09-27.md).
Current-web research is blocked until a reviewed safe search adapter is configured; library retrieval remains available.
Empty semantic results fall back to the existing scoped lexical library retrieval, allowing saved
items to remain discoverable while their Intelligence index is incomplete. Gateway requests use
the [documented JSON schema response format](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions/structured-outputs).
The transport schema accommodates varied registered tool inputs; strict product Zod validation,
tool policy and same-run citation verification remain authoritative after the response.
Source links are rendered only from authoritative evidence cards. If a model copies a URL
verbatim from the evidence it cites, answer policy replaces it with a source-card cue. URLs
that are invented, executable or present only in uncited evidence are rejected.
