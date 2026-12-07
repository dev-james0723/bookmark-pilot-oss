# Provider Capability Matrix

| Provider / Method | Official API | Requires X Identity | Collection Enumeration | Incremental Sync | Credentials Location | Known Limitations |
| --- | --- | --- | --- | --- | --- | --- |
| **Standalone Local** (`local`) | N/A | No | Local folders/views | Local | Local `.env.local` | No cloud sync unless DB configured |
| **X (Twitter) OAuth 2.0 PKCE** (`x`) | Yes (BYO App) | No (X is optional) | Folders tier-dependent | Bounded polling | Encrypted server/local store | Metered X API; no native Save webhook; browser/iOS share clicks are unverified observations until official API poll |
| **Instagram A: Meta Export** (`meta_export`) | Yes | No | Partial | No (manual export) | Local file import only | Manual Accounts Center JSON/ZIP; some items may be unassigned |
| **Instagram B: Share Capture** (`share_capture`) | Yes | No | No | Per-item user action | Local | Captures individual shared URLs only |
| **Instagram C: Graph API** (`instagram_graph_api`) | Yes | No | No | No | User OAuth | Official Meta Graph API covers professional media metadata, NOT personal Saved Collections |
| **Instagram D: Instagrapi Local** (`instagrapi_local`) | **No (Unofficial)** | No | Yes | Yes (bounded ticks) | Local OS Keychain only | Subject to Meta ToS and owner consent; pauses on 2FA/challenges/rate-limits; never bypasses challenges or uses proxy evasion; does NOT grant Shared Brain publication |
| **Obsidian Bridge** (`obsidian`) | Local Vault / Plugin | No | Vault-native | Two-way revisioned | Local vault | Digest mismatch preserves user edits without overwrite |
| **Shared Brain (OCS C03/C05)** (`ocs-shared-brain`) | OCS Contract | No | Scoped projections | Idempotent candidate writes | Local OCS grants | Default `source_only` (disabled); agents propose `candidate` tier only; owner promotes canonical |
| **Screenpipe** (`screenpipe`) | Optional Local API | No | Correlation only | Read-only | Localhost only | Never launches competing daemon; raw screenshots stay local; mobile uses user-invoked share |
| **AI Providers** (`ai-providers`) | Local / User BYO | No | N/A | N/A | Local / User API key | `none` ($0) keeps core library usable; `ollama` ($0 API); `openai`/`anthropic`/`gateway` metered to user key |
