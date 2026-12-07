
<!-- TOKEN-PILOT:START -->
## Token Pilot (project lifecycle)
Continue the current request without an onboarding summary or an already-answered question.
If SessionStart has not supplied Token Pilot memory in this task, run `python3 '/Users/ouxianxing/Documents/Bookmark Pilot/.agents/skills/token-pilot/scripts/autopilot.py' resume --root '/Users/ouxianxing/Documents/Bookmark Pilot'` once.
Use its session_id/revision; current instructions override fallible saved memory. Recheck stale evidence. Select Quick/Standard/Deep by scope; preserve requirements, verification and permission boundaries.
Before finalizing each task, automatically save durable decisions, constraints, verified work and next steps using `python3 '/Users/ouxianxing/Documents/Bookmark Pilot/.agents/skills/token-pilot/scripts/autopilot.py' checkpoint --root '/Users/ouxianxing/Documents/Bookmark Pilot' --session SESSION_ID` with JSON on stdin. Construct the JSON from context; never ask the user to prepare it. Schema: `.agents/skills/token-pilot/references/automation.md`. Append one concise usage/cost comparison paragraph in the user's language; no graphs, images or tables. retaining observed/estimated/unknown labels. If `.token-pilot/continuation-policy.json` is enabled, read `.agents/skills/token-pilot/references/continuation.md` and automatically dispatch a safe-boundary handoff for active work when its policy triggers. Completed work stops. Do not repeat setup when `.token-pilot/install.json` exists.
<!-- TOKEN-PILOT:END -->
