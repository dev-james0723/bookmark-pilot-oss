# Open Cognitive Stack — Memory, Obsidian, Screenpipe, Agent & Dashboard Contracts

Bookmark Pilot Open Source Edition implements the frozen Open Cognitive Stack (OCS) v1 contracts without creating a competing memory authority, competing screen-recording daemon, or competing Obsidian knowledge store.

## 1. Shared Brain Memory-Source Adapter (`C03/C05`)

- **Implementation**: `lib/integrations/ocs-shared-brain.ts`, `integrations/ocs-pack/memory_source_adapter.py`
- **Strict Layer Separation**:
  1. `raw_source_evidence`
  2. `normalized_record`
  3. `derived_ai_analysis`
  4. `inferred_preference`
  5. `user_confirmed_knowledge`
- **Candidate-Only Rule**: Saved bookmarks ALWAYS enter Shared Brain with `tier: "candidate"`. Agents cannot promote records to `canonical`; canonical promotion remains an owner-only OCS operation (`ocs memory promote`).
- **Default Off**: `OCS_SHARED_BRAIN_MODE` defaults to `source_only` (zero publication). Users explicitly opt in to `selective` (per-account, per-collection, per-topic, or per-item) or `broad` modes.
- **Correction & Retraction Propagation**: Corrections increment `sourceRevision` and `expected_version` with `kind: "correction"` and never silently delete independent user-authored notes.
- **Independent Readback**: Readback verification requires `readerAgentId !== writerAgentId`, checks exact `version` and `contentDigest`, and rejects unauthorized or revoked agents (`BRAIN_AGENT_UNAUTHORIZED` / `BRAIN_SCOPE_DENIED`).

## 2. Obsidian Bridge & Graph Projection (`C06/C07`)

- **Implementation**: `lib/obsidian-sync-contract.ts`, `lib/integrations/ocs-obsidian-bridge.ts`, `integrations/obsidian-bookmark-pilot/`
- **Multi-Source Support**: Preserves numeric X IDs (`^\d{1,25}$`) and extends to multi-platform IDs (`x_`, `ig_`, `threads_`, `web_`, `note_`).
- **Managed Frontmatter**: Writes `ocs_id`, `ocs_scope`, `ocs_version`, `ocs_digest`, `ocs_managed: true`.
- **Conflict Protection**: Recomputes SHA-256 of the note body on disk before updating annotations. On mismatch, reports `conflict_preserved_user_edit` and leaves user edits untouched.

## 3. Universal Agents & Collection Intelligence

- **Implementation**: `lib/integrations/universal-agents.ts`
- **Supported Runtimes**: Claude Code, Codex, Antigravity, generic MCP clients, and `local-fallback` when native agent provisioning is unavailable.
- **Guarantees**: Stable `agentId` per `(workspaceId, collectionId)`, idempotent registration (no duplicate agents), revocable hashed tokens, scoped collection access, and zero hard-coded private workspace/agent IDs.

## 4. Unified Dashboard Health (`C14`)

- **Endpoint**: `GET /api/ocs/health` (`lib/integrations/ocs-dashboard.ts`)
- **Contract**: Emits `OcsCapabilityHealth` (`component_id: "pack.bookmark-pilot"`, `installed`, `configured`, `active`, `reachable`, `authorized`, `tested`, `version`, `checked_at`, `limitations[]`) plus truthful source/AI/Obsidian/Shared Brain/worker telemetry. Never fabricates success or marks submitted jobs completed.
