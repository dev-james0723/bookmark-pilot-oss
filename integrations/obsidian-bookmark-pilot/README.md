# Bookmark Pilot Bridge (development preview)

Use the **existing vault**. This desktop Obsidian plugin is not an independent
graph database and does not require an AI API key. The existing Bookmark Pilot
Graph page reads the scoped vault graph.

## Local setup

1. If Obsidian is missing, download it from https://obsidian.md/download.
   Open your existing vault; create a vault in Obsidian only if none exists.
2. From the Bookmark Pilot repository root, using Node 22+:
   node integrations/obsidian-bookmark-pilot/setup.cjs list
   This lists registered vaults, including multiple names. It does not crawl
   home directories and does not modify files.
3. Install into the explicitly selected registered vault:
   node integrations/obsidian-bookmark-pilot/setup.cjs install --vault YOUR_REGISTERED_ID --origin https://YOUR_BOOKMARK_PILOT_HOST
   The installer preserves existing notes and does not enable community plugins.
4. In that vault, enable Bookmark Pilot Bridge in Obsidian Community plugins.
   Verify the website origin, and explicitly enable two-way synchronization
   if you want writes. Start / pair, copy the five-minute single-use code,
   open Bookmark Pilot /graph, and complete pairing. Permit the browser's
   loopback connection if prompted.
5. Select Sync all saved X bookmarks. Automatic sync is optional while the
   website is open and Obsidian is running. The plugin can be configured to
   start on app launch. To switch vaults, disconnect and pair the other vault.

## Synchronization contract

- Source: existing stored, canonical X posts, across the owner's connected
  accounts. No additional X API or paid AI request is made by this sync.
  It cannot retrieve X bookmarks that Bookmark Pilot has not imported.
- Canonical X post IDs prevent duplicate managed notes inside the selected
  Social Intelligence scope. Existing recognized AC notes are reused.
- Generated notes contain source metadata and wikilinks to saved topic notes.
  The designated annotation block is the only local text synchronized back.
  Website annotations are edited in the bookmark Actions tab. A 2,000-byte
  annotation limit applies. Freeform handwritten text outside the block remains
  local. No deletion, unbookmark, or automatic conflict overwrite is performed.
- A three-way baseline protects local edits. Cloud updates use a conditional
  expected-value write. Conflicting, missing or oversized annotations are
  reported, not overwritten. Graph projection is local and only includes
  scoped metadata and resolved links.
- Pairing is origin-, workspace- and vault-bound. The bridge is loopback-only,
  requires an explicit Obsidian permission and a browser pairing grant, and
  supports revocation. No X OAuth token is sent to the plugin.
- Current website/backend remain single-owner. A self-hosted instance must use
  its own isolated database, X OAuth setup, store secret and configured owner.
  This is not a hosted multi-tenant release.

## Development / release gates

Build the committed single-file plugin from the source modules with
node integrations/obsidian-bookmark-pilot/build.cjs
and check it with the same command plus --check.

Before enabling this development preview in a real vault, complete a separate
security review of desktop filesystem confinement (including symlinks),
native Obsidian and browser pairing end-to-end acceptance, scale/performance,
and staged backend deployment. Do not expose the owner's existing backend to
other users. Public distribution, license choice, signed/reviewed installer
and multi-tenant hosting are distinct release decisions.

References: https://docs.obsidian.md/Plugins/Vault ,
https://obsidian.md/help/uri ,
https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access .
