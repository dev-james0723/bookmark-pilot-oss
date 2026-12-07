# Bookmark Pilot UI Redesign — 2026-09-27

## Goal

Perform a major UI simplification and visual redesign of Bookmark Pilot. The current product feels too complex, too button-heavy, too dashboard-like, and visually noisy. Keep all useful capabilities, but reorganize them so the product feels like a calm, intelligent private research library rather than an admin dashboard.

## Required design workflow

Use the installed composite skill at `~/.claude/skills/ui-improvement/SKILL.md`.

Use its specialist modules where relevant:
- frontend-design
- apple-design
- beautiful-shadows
- accessibility
- design-review
- emil-design-eng
- shadcn
- adapt
- better-interface
- interaction-design

Also use existing local skills when helpful:
- design-taste-frontend
- high-end-visual-design
- minimalist-ui
- gsap-*
- ux-heuristics
- webapp-testing

Do not blindly combine conflicting style prescriptions. The composite skill owns routing and sequencing.

## Hard constraints

- The worktree is already heavily dirty with offline, Watch It, notification, intelligence, and Bookmark Agent X work.
- DO NOT reset, stash, checkout, clean, discard, overwrite, or reformat unrelated unfinished work.
- DO NOT commit, push, or deploy in this pass.
- Keep backend/data/API/Supabase logic intact unless a UI compile error strictly requires a tiny interface adjustment.
- Preserve current routes and features.
- Preserve Library filters, Ask Library, bookmark detail, offline caching, Watch It/video states, search, notifications, review, graph, projects, and settings. Simplify how they are surfaced, not what exists.
- Respect reduced motion and accessibility.
- Avoid generic AI dashboard aesthetics.

## Current evidence

Before screenshots:
- desktop Library: /tmp/bookmark-pilot-library-before-desktop.png
- mobile Library: /tmp/bookmark-pilot-library-before-mobile.png
- desktop Today: /tmp/bookmark-pilot-today-before-desktop.png
- mobile Today: /tmp/bookmark-pilot-today-before-mobile.png

Observed problems:
1. 248px dark sidebar plus sticky utility bar creates too much chrome.
2. Navigation duplicates Chinese + English labels everywhere.
3. Tiny mono uppercase labels create visual noise.
4. Six permanent mobile nav items are overcrowded.
5. The offline status toast overlaps mobile navigation.
6. Too many filters/actions are simultaneously visible in the Library.
7. Important content competes with controls and status metadata.
8. The visual language reads like a SaaS/admin dashboard rather than a personal research instrument.
9. Cards/pills/radii are overused as default grouping.
10. GSAP reveal motion is broader than necessary; motion should be focused on meaningful state changes.

## Desired direction: Research Folio

Bookmark Pilot should feel like a quiet, high-end editorial research folio with software intelligence underneath.

Principles:
- Content first.
- Crisp typography, strong whitespace, restrained cobalt accent tied to the existing Bookmark Pilot mark.
- Neutral paper-like base, but not a trendy cream/serif template.
- Mostly sans-serif; typography and layout should carry the identity.
- Thin structural rules, not cards around everything.
- Fewer persistent surfaces.
- One obvious action per context.
- Secondary actions become contextual menus, sheets, or disclosure.
- Hover/tap states should feel physical and immediate.
- Motion is subtle, fast, and interruptible.
- Shadows only for real elevation.
- Mobile should be designed as a separate hierarchy, not wrapped desktop.

## Shell redesign

Desktop:
- Reduce the sidebar substantially. Prefer a compact rail or lighter navigation treatment.
- Keep primary destinations quickly reachable while reducing duplicated labels and decorative status.
- Move low-frequency routes/settings into a compact secondary area or menu if appropriate, but keep all routes accessible.
- Simplify the top utility area. It should not constantly announce implementation details like "Live X data · Supabase".
- Notifications/settings should remain discoverable but quieter.

Mobile:
- Replace the overcrowded six-item bottom dock with a smaller primary set and a "More" or equivalent secondary access pattern.
- Ensure offline/status UI never covers navigation or content.
- Respect safe-area insets.

## Library redesign

- Make search the main control.
- Keep only the most useful smart views visible by default.
- Put the full advanced filter set behind one clear Filter control/sheet/popover.
- Keep all existing filter capabilities.
- Reduce tag/chip overload on each bookmark.
- Prefer an editorial collection layout. Desktop can be a 2-column grid/list hybrid; mobile should be a clean single-column reading flow.
- Media/thumbnail should be meaningful, not decorative.
- Actions should appear contextually rather than as repeated permanent buttons.
- Detail dialog behavior must keep working.
- Ask Library should be easy to find, but not compete with every bookmark.
- Offline readiness should be a calm status, not a persistent floating obstruction.

## Today redesign

- Make it a useful daily briefing rather than a large dashboard.
- Lead with the most valuable pick/brief, then the rest of the day's research.
- Remove redundant labels and decorative metrics.
- Project Radar and sync status should be secondary support, not co-equal panels.
- Keep all existing content and links.

## Interaction

- Immediate press feedback.
- Subtle spring/scale for touchable controls when appropriate.
- Menus/sheets should originate spatially from their trigger.
- No broad reveal animation on every section.
- Respect `prefers-reduced-motion`.
- Loading, offline, error, and empty states should be calm and explicit.

## Implementation scope

Primary files likely include:
- app/(app)/workspace-shell.tsx
- app/(app)/library/page.tsx
- app/(app)/library/library-client.tsx
- app/(app)/today/page.tsx
- app/globals.css
- UI-only files under app/(app)/library/ as needed

Avoid backend/API/lib churn.

## Verification

After implementation:
1. Run `npm run typecheck`.
2. Run `npm run lint`.
3. Run relevant tests, ideally `npm test` unless clearly too broad.
4. Run `npm run build`.
5. Use Playwright to capture:
   - 1440x1000 Library
   - 390x844 Library
   - 1440x1000 Today
   - 390x844 Today
6. Do one bounded visual correction pass.
7. Report changed files and any deferred issues.

Do not claim success without rendered screenshot verification.
