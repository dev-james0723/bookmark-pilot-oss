# Bookmark Pilot — Open Source Edition (v1.0 RC)

[繁體中文 README](README.zh-TW.md)

**Bookmark Pilot** is a modular, self-hostable, local-first personal bookmark and collection intelligence platform. It preserves full-fidelity saved content from X, Instagram, web links, and notes, connects cleanly to your Obsidian vaults, and integrates with the [Open Cognitive Stack](docs/MEMORY-AND-AGENT-CONTRACTS.md) (Shared Brain, MCP agents, Screenpipe, and Unified Dashboard).

## Key Capabilities

- **Local-First & Standalone**: Works out of the box with zero social accounts and zero AI API keys (`BOOKMARK_PILOT_AUTH_MODE=local`, `BOOKMARK_AI_PROVIDER=none`).
- **Decoupled Identity & Tenancy**: Run standalone, X-only, Instagram-only (without X identity), dual-platform, or isolated multi-user workspaces with server-side tenant authorization and database RLS.
- **X (Twitter) Official Integration**: BYO developer app with OAuth 2.0 PKCE, multi-account isolation, historical backfill, incremental polling, explicit daily request budgets, and truthful separation between browser/share observations and official X API verification.
- **Instagram Saved Collections**: Capability-based provider supporting (A) official Meta JSON/ZIP exports, (B) user-invoked share/URL capture, (C) official Instagram Graph API where supported, and (D) optional local read-only Instagrapi connector with explicit unofficial disclosure and challenge-pause safeguards.
- **Complete Feature Parity**: Eight taxonomy categories, Smart Views, bilingual/semantic retrieval, Watch It video timestamps & analysis, Agent X & Ask Library, Collection Intelligence, offline/PWA support, and portable import/export. See [FEATURE-PARITY-INVENTORY.json](docs/FEATURE-PARITY-INVENTORY.json).
- **Open Cognitive Stack Ready**: Implements OCS `C01` identity, `C03/C05` candidate-only Shared Brain memory-source adapter (`source_only` by default), `C06/C07` Obsidian managed frontmatter & two-way annotation conflict protection, optional Screenpipe correlation, universal MCP agent bindings (Claude Code, Codex, Antigravity), and `C14` Unified Dashboard health (`/api/ocs/health`).

## Quick Start (Local-First)

```bash
# 1. Preview detected runtimes, Obsidian vaults, OCS, and agent CLIs (read-only)
./scripts/install.sh --preview

# 2. Initialize standalone local-first configuration (.env.local) & install dependencies
./scripts/install.sh --install

# 3. Start Bookmark Pilot locally
npm run dev
```

Open `http://localhost:3000`. Check operational health at `http://localhost:3000/api/ocs/health`.

### Container Deployment (Docker)

```bash
cp .env.example .env.local
# Edit TOKEN_ENCRYPTION_KEY in .env.local
docker compose up -d --build
```

## Documentation

- [Architecture & Dependency Map](docs/ARCHITECTURE.md)
- [Provider Capability Matrix](docs/PROVIDER-CAPABILITY-MATRIX.md)
- [Memory & Agent Integration Contracts (OCS)](docs/MEMORY-AND-AGENT-CONTRACTS.md)
- [Feature Parity Inventory (Machine-Readable)](docs/FEATURE-PARITY-INVENTORY.json)
- [Security & SPDX Licensing Report](docs/SECURITY-AND-LICENSING.md)
- [Private Overlay Migration & Rollback Plan](docs/MIGRATION-AND-ROLLBACK.md)
- [Security Policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [License (Apache-2.0)](LICENSE)
