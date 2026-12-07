---
name: Bookmark Pilot — Mail v3
description: A compact workspace for saved sources, research evidence and reviewed actions.
colors:
  primary: "#1D4ED8"
  canvas: "#F8FAFC"
  surface: "#FFFFFF"
  subtle: "#F4F4F5"
  text: "#18181B"
  muted: "#52525B"
  border: "#E4E4E7"
  selected: "#EFF6FF"
  primary-hover: "#1E40AF"
  error: "#B91C1C"
  error-surface: "#FEF2F2"
  error-border: "#FECACA"
  dark-canvas: "#191A1E"
  dark-surface: "#202126"
  dark-subtle: "#292B32"
  dark-text: "#F4F4F5"
  dark-muted: "#BFC2CE"
  dark-border: "#3C3F48"
  dark-primary: "#9AC4FF"
typography:
  micro-metadata:
    fontSize: "11px"
  metadata:
    fontSize: "12px"
  control:
    fontSize: "13px"
  list-title:
    fontSize: "15px"
  section-heading:
    fontSize: "18px"
  phone-reader-title:
    fontSize: "21px"
  phone-page-heading:
    fontSize: "22px"
  desktop-page-heading:
    fontSize: "24px"
  desktop-reader-title:
    fontSize: "26px"
  title:
    fontFamily: "Manrope, PingFang TC, Noto Sans TC, Helvetica Neue, sans-serif"
    fontSize: "20px"
    fontWeight: 650
    lineHeight: 1.2
  body:
    fontFamily: "Manrope, PingFang TC, Noto Sans TC, Helvetica Neue, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.7
  label:
    fontFamily: "Manrope, PingFang TC, Noto Sans TC, Helvetica Neue, sans-serif"
    fontSize: "14px"
    fontWeight: 550
    lineHeight: 1.4
rounded:
  control: "6px"
  row: "0px"
  micro: "4px"
  badge: "5px"
  section: "8px"
  overlay: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  base: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    padding: "7px 12px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    padding: "7px 12px"
  list-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.row}"
    padding: "12px"
  list-row-selected:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.text}"
    rounded: "{rounded.row}"
    padding: "12px"
---

# Bookmark Pilot — Mail v3 Design System

## Overview

**Creative North Star: "shadcn/ui Mail v3 research workspace"**

The visual authority is James's approved PRD and DESIGN-CONTRACT.json dated 2026-10-18. The template is fixed to shadcn/ui Mail v3 at commit `84bd724d97005f98b54d064aed5883b79aac1fd3` under the archived MIT license. The workspace puts saved content, selected-source context and existing research operations within a compact reading layout.

**Key Characteristics:**

- Compact navigation, list and persistent reader with visible selected state.
- Quiet neutral surfaces, fine panel borders and one blue interaction accent.
- Readable Chinese and English content with real source attribution.
- Consistent controls, local recovery states and preserved workflow context.

## Colors

The frontmatter records the default light palette used by the shared CSS tokens in `app/mail-workspace.css`. Primary identifies actions, focus and current navigation. Selected marks the open bookmark. Muted text remains readable on both surface and canvas backgrounds.

All eight taxonomy IDs and their existing background/foreground pairs remain authoritative in `lib/taxonomy.ts` and the retained tone rules in `app/globals.css`. Primary tags use their parent category tone; color is accompanied by readable text. Unknown categories use the existing Reference fallback.

The existing system dark preference receives corresponding semantic surface, text and focus colors in the shared stylesheet. A compact System / Light / Dark selector preserves a per-device display preference without changing data or account state.

## Typography

Manrope is the existing interface font, followed by the existing CJK fallbacks. IBM Plex Mono remains reserved for technical text and timestamps. Workspace headings use 20–24px; selected-source headings use 24–28px; reader prose uses at least 16px with 1.65–1.75 line height. Metadata uses 12–14px and retains the same contrast requirement.

Phone inputs use at least 16px. Titles and excerpts in the compact list are bounded to two lines; complete text remains available in the reader. Long titles, URLs and mixed scripts wrap without expanding the page width.

## Layout

At widths of 1280px and above, the shell uses 224px navigation, a 400px list and the remaining width for the reader. From 1024px to 1279px, navigation collapses to 64px and the list uses 340px. Below 1024px, users move from list to reader and return to preserved filter, scroll and focus state.

The global topbar spans the full viewport at 48px. The compact list search and quick filters follow the pinned Workbench mockup. The acceptance targets for the first list row are y≤180px on desktop and y≤210px on phones. These are measured acceptance requirements, not a substitute for runtime evidence.

The global offline status occupies 24px. Phone navigation accounts for safe-area insets and is removed during focused reading, then restored on return. The Reader has exactly one scroll owner containing its title, sticky underline tabs and persistent content panels; the compact back/source toolbar remains above it.

## Elevation & Depth

Panel borders and tonal surface differences express the resting hierarchy. Menus and dialogs use the shared shadow `0 12px 32px rgb(24 24 27 / 12%)`. The Ask Library panel uses a restrained edge shadow to identify its temporary layer.

Focus uses a visible 2px primary outline with adequate offset. Surface and focus colors remain distinct in the system dark preference.

## Shapes

Controls use the control radius, bookmark rows use the row radius, and modal overlays use the overlay radius. Thumbnails are small supporting previews with a 56×44px list frame (72×54px in video evidence rows). Icons retain the existing Phosphor family.

## Components

### Navigation and workspace

The shared shell owns all existing workspace destinations and keeps the Agent X host mounted during navigation. Smart Views use the exact existing predicates. Narrow-screen navigation exposes the same destinations through the dock and menu.

### Bookmark list

The primary topic sits at the upper left, followed by the title, compact excerpt, optional thumbnail and real source metadata. Selection uses the shared selected surface and a fine left rule; the list uses shared dividers rather than stacked rounded cards. A row opens its source without requesting paid analysis or changing authorization.

### Reader

Reader mode is Read; list mode is Operate, as recorded in the Library surface brief. Content, analysis, video when present, and actions use semantic tabs. Panels remain mounted on tab switches, preserving their scroll positions and player lifetime. Changing the bookmark releases bookmark-specific resources.

### Controls and state

Buttons provide hover, focus, disabled and busy feedback. Transitions use 140ms; reduced-motion preferences remove nonessential transitions and animation. Phone controls use 44px targets where required by the interaction. Dialogs use the existing Radix focus and dismissal behavior.

Ask Library stays mounted while its panel is closed. Existing action payloads, owner permissions, offline caching and approval boundaries remain unchanged. Loading, empty, unavailable and permission states explain the next useful action without inventing successful data.

## Do's and Don'ts

### Do

- Do keep the locked Mail v3 composition and shared semantic tokens.
- Do preserve source attribution, exact taxonomy meanings and existing authorization.
- Do retain keyboard focus, list context, media state and readable recovery paths.
- Do distinguish measured runtime evidence, scripted fixtures and live provider checks.

### Don'ts

- Don't introduce another template, oversized hero or disconnected visual system.
- Don't replace real source, analysis, relationships or action results with demo data.
- Don't let a purely visual transition request paid processing or external execution.
- Don't claim release readiness before the acceptance receipts and review are complete.


## Full V3 re-delivery — 2026-10-19

The rejected 1b4e92d release is not a visual acceptance baseline. Match the pinned Workbench/Focus/Mobile List/Mobile Reader mockups spatially while preserving real Bookmark Pilot content, not illustrative counts or invented source art.

Summary precedes the original provider embed; the source block has its own `pilot-source-section` namespace to prevent legacy centered-layout rules. Video score controls participate in normal flow, never overlay thumbnails. Missing thumbnails show a timestamp fallback, not broken-image decoration.

Projects and Graph now project the existing owner-scoped, bounded bookmark page (up to 500 records). Counts and category links derive from stored associations only, with explicit loaded/total coverage. Empty data renders empty states, not historic sample projects or fictitious graph nodes.

The runtime font variable is resolved on the body that owns Next/font variables, not on a root where the variable is undefined. Reading text must never fall back to a 14px Times heading.

Visual tests include measured source-heading alignment, typography, single-scroll ownership, score/thumbnail non-overlap, actual pointer/touch tab navigation, source summary order, state preservation and all-route Light/Dark screenshots. Local fixtures are never described as real iPhone or live X-provider acceptance.

Detector review: the recorded detector pass reported semantic-token size and radius advisories plus a full-bleed offline modal padding finding. The modal owns a padded internal panel. Design-system sidecar drift is documented separately; the earlier count cannot be treated as a fresh post-update detector result.
