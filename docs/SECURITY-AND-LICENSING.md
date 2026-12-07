# Security & SPDX Licensing Report

## 1. License Recommendation & SPDX Dependency Audit

- **Recommended License for Original Reusable Code**: **Apache-2.0** (see `LICENSE` and `NOTICE`).
- **Audited Locked Packages**: `551` direct and transitive packages in `package-lock.json` (full machine-readable inventory in `docs/SPDX-LICENSE-INVENTORY.json`).
- **Permissive Breakdown**:
  - `MIT`: 440
  - `Apache-2.0`: 45
  - `ISC`: 20
  - `MPL-2.0`: 15
  - `BSD-2-Clause`: 7
  - `BSD-3-Clause`: 3
  - `BlueOak-1.0.0`, `Python-2.0`, `CC-BY-4.0`, `CC0-1.0`, `0BSD`: 1 each
- **Flagged Dependencies Requiring Disclosure (Non-OSI / Weak Copyleft)**:
  1. `gsap` (`3.13.0`) & `@gsap/react` (`2.1.2`): **GSAP Standard "No Charge" License** (`https://gsap.com/standard-license`). Disclosed in `NOTICE`. Not vendored in this repository. Recommended follow-up for strict OSI-only distributions: replace GSAP transitions with `motion` (MIT) or CSS keyframes.
  2. `@img/sharp-libvips-*` (`1.3.3` / `0.35.4`): **LGPL-3.0-or-later** optional transitive binaries installed via npm for Next.js image optimization. Compatible with Apache-2.0 when dynamically consumed and unmodified.

## 2. Security Controls Verified

- **Untrusted Data Framing**: Social posts, captions, imported archives, screenshots, and retrieved memories are wrapped in `[UNTRUSTED_SOURCE_DATA]` boundaries and never granted mutation or agent policy authority.
- **Tenant Isolation**: Workspace and provider-account access enforced server-side (`lib/identity/installation.ts`, `proxy.ts`, `lib/owner-api.ts`) plus PostgreSQL RLS (`supabase/migrations/202612070001_oss_identity_and_tenancy.sql`). Negative cross-tenant access tests pass.
- **Credential & Secret Hygiene**:
  - Zero private credentials, tokens, personal bookmarks, private vault paths, or owner handles in the sanitized release candidate or its clean Git history.
  - API bridge and collection-agent tokens stored only as SHA-256 hashes.
  - Local Instagrapi connector credentials stay strictly in the user's local OS Keychain; provider challenges pause execution rather than bypassing.
- **Disconnect, Revoke, Export & Deletion**: Supported via `TenantWorkspaceRegistry.disconnectProviderAccount`, `UniversalCollectionAgentRegistry.revokeCollectionAgent`, `OcsSharedBrainAdapter.revokeGrant`, and `scripts/setup-wizard.mjs --export|--uninstall|--rollback`.
