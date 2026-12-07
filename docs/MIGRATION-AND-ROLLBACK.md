# Private Overlay Compatibility, Migration & Rollback Plan

## 1. Preserving the Existing Private Production Deployment

Existing private Bookmark Pilot deployments (on the legacy `implementation/website` branch) remain untouched and authoritative for private production.

The public release candidate is extracted into an independent, sanitized repository with clean Git history and zero private data, credentials, or personal identifiers.

## 2. Consuming the Public Core from a Private Overlay

The private deployment can adopt the public core without data loss or divergence:

1. **Additive-Only Database Migration**:
   - `supabase/migrations/202612070001_oss_identity_and_tenancy.sql` creates new tables (`bp_installations`, `bp_users`, `bp_workspaces`, `bp_workspace_members`, `bp_provider_accounts`, `bp_instagram_source_grants_v2`) without altering or dropping `bookmark_pilot_x_connection`, `bookmark_pilot_bookmarks`, `bookmark_collection_state`, or `bookmark_instagram_source_grants`.
2. **Dual-Session Backward Compatibility**:
   - `proxy.ts` and `lib/owner-api.ts` accept both the new standalone/multi-tenant `bp_session` cookie AND the existing `bp_x_session` cookie.
   - Existing `X_OWNER_USERNAME`, `X_CLIENT_ID`, `X_CLIENT_SECRET`, and `TOKEN_ENCRYPTION_KEY` continue working unchanged.
3. **Private Overlay Configuration**:
   - Keep private `.env.local`, private Obsidian vault path, private Shared Brain policies, and private AC/Instagram LaunchAgent scripts outside the public repository.
   - Never restart unrelated workers or rotate existing production credentials during core upgrades.

## 3. Staged Migration Procedure

1. Take a verified database backup and configuration snapshot (`./scripts/install.sh --backup`).
2. Apply additive SQL migration `202612070001_oss_identity_and_tenancy.sql` in an isolated staging database first.
3. Backfill one `bp_users` + `bp_workspaces` row mapping the existing private owner record into `bp_provider_accounts` (preserving all existing bookmark, collection, note, agent, Obsidian, and memory IDs).
4. Run full local verification (`npm run verify`) against the staged candidate.
5. Deploy only after explicit owner release authorization.

## 4. Safe Rollback Procedure

1. Restore previous application revision; do **not** run destructive `DROP TABLE` statements.
2. Restore `.env.local` from SHA-256 verified backup snapshot (`./scripts/install.sh --rollback`).
3. New additive tables remain safely dormant; all existing bookmarks, notes, OAuth tokens, Obsidian files, and Shared Brain records remain intact.
