# Bookmark Pilot Open Source Edition — Architecture & Dependency Map

## 1. Layered Modular Separation

Bookmark Pilot separates reusable open-source core modules from provider adapters, local connectors, Open Cognitive Stack integrations, and private per-user overlays:

```
+-------------------------------------------------------------------+
| Private User Overlay (.env.local, private vaults, user tokens)    |
+-------------------------------------------------------------------+
| Open Cognitive Stack Pack (integrations/ocs-pack/, /api/ocs/*)    |
|  - C01 Identity | C03/C05 Shared Brain | C06/C07 Obsidian | C14   |
+-------------------------------------------------------------------+
| Provider & Ecosystem Adapters (lib/providers/, lib/integrations/) |
|  - X OAuth2 PKCE (BYO) | Instagram (A/B/C/D) | AI (none/local/BYO)|
|  - Obsidian Bridge     | Screenpipe (opt-in) | Universal Agents   |
+-------------------------------------------------------------------+
| Identity & Multi-Tenant Core (lib/identity/, proxy.ts, RLS SQL)   |
|  - Installation -> User -> Workspace -> ProviderAccount           |
+-------------------------------------------------------------------+
| Bookmark Pilot Application Core (app/, lib/, supabase/)           |
|  - Library, Smart Views, 8-Taxonomy, Search, Watch It, Agent X,   |
|    Collection Intelligence, Offline PWA, Import/Export            |
+-------------------------------------------------------------------+
```

## 2. Core Boundaries

1. **Identity Decoupling**: Application authentication (`bp_session` in `lib/identity/session.ts`) is independent of any social provider. Legacy `bp_x_session` remains supported for private overlay compatibility.
2. **Untrusted Content Isolation**: Social posts, imported archives, screenshots, and retrieved memories are framed as untrusted data (`[UNTRUSTED_SOURCE_DATA]`) and never granted mutation or policy authority.
3. **Storage & Persistence**:
   - Standalone local-first operation works with browser IndexedDB (`lib/offline-db.ts`), local filesystem/Obsidian exports, and zero external DB required.
   - Cloud/multi-user deployments use PostgreSQL/Supabase with additive migrations (`supabase/migrations/202612070001_oss_identity_and_tenancy.sql`) and strict Row Level Security.
4. **Upstream Compatibility**: Existing private deployments consume this exact public core plus a non-invasive private overlay (`.env.local`, existing `bookmark_pilot_x_connection` table, private Obsidian vault, and private Shared Brain policies).
