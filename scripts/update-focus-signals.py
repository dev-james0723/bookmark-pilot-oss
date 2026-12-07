#!/usr/bin/env python3
import json
import os
import re
import time
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

HOME = Path.home()
WINDOW_DAYS = 14
CUTOFF = datetime.now(timezone.utc) - timedelta(days=WINDOW_DAYS)

PROJECT_RULES = {
    "D Festival": r"d festival|agent d|d·signature|repertoire|applicant|admin portal",
    "Raffi": r"raffi|postriff|brand voice|publishing|social media",
    "Token Pilot": r"token pilot|prompt pilot|jev|cli provider",
    "PonderBean": r"ponderbean|production desk|video pipeline",
    "Bookmark Pilot": r"bookmark pilot",
    "My Best Life OS": r"best life|life os",
    "Music & teaching": r"theory|pedagogy|piano|score|godowsky|music",
}

TOPIC_RULES = {
    "AI Agents": r"agent|agentic|multi-agent|ai agent",
    "Frontend Motion": r"animate|animation|gsap|flip|motion|air draw",
    "Admin Systems": r"applicant|admin|cms|portal",
    "Video Workflow": r"video|ffmpeg|claude-video|subtitle",
    "Developer Tooling": r"cli|jev|provider|codex|claude",
    "Social Automation": r"social|publishing|brand voice|campaign",
    "Product Design": r"component|ui|ux|design|template",
}

def add_matches(text, source, project_counts, topic_counts):
    lowered = text.lower()
    for label, pattern in PROJECT_RULES.items():
        if re.search(pattern, lowered, re.I):
            project_counts[label][source] += 1
    for label, pattern in TOPIC_RULES.items():
        if re.search(pattern, lowered, re.I):
            topic_counts[label][source] += 1

def scan_codex(project_counts, topic_counts):
    path = HOME / ".codex" / "session_index.jsonl"
    if not path.exists():
        return
    for line in path.read_text(errors="ignore").splitlines():
        try:
            row = json.loads(line)
            stamp = datetime.fromisoformat(row["updated_at"].replace("Z", "+00:00"))
        except Exception:
            continue
        if stamp < CUTOFF:
            continue
        add_matches(row.get("thread_name", ""), "codex", project_counts, topic_counts)

def scan_claude(project_counts, topic_counts):
    root = HOME / ".claude" / "projects"
    if not root.exists():
        return
    cutoff_ts = CUTOFF.timestamp()
    for folder in root.iterdir():
        if not folder.is_dir():
            continue
        hits = 0
        for file in folder.glob("*.jsonl"):
            try:
                if file.stat().st_mtime >= cutoff_ts:
                    hits += 1
            except OSError:
                pass
        if hits:
            decoded = folder.name.replace("-", " ")
            for _ in range(min(hits, 8)):
                add_matches(decoded, "claude", project_counts, topic_counts)

def build_rows(kind, counts):
    if not counts:
        return []
    totals = {label: sum(parts.values()) for label, parts in counts.items()}
    max_count = max(totals.values()) or 1
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=3)
    rows = []
    for label, total in sorted(totals.items(), key=lambda pair: pair[1], reverse=True):
        if total <= 0:
            continue
        weight = min(1.0, 0.35 + 0.65 * (total / max_count))
        rows.append({
            "label": label,
            "kind": kind,
            "weight": round(weight, 4),
            "source_breakdown": dict(counts[label]),
            "evidence_count": total,
            "window_days": WINDOW_DAYS,
            "updated_at": now.isoformat(),
            "expires_at": expires.isoformat(),
        })
    return rows

def load_config():
    path = HOME / ".config" / "bookmark-pilot" / "focus-sync.env"
    values = {}
    for line in path.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    return values

def push(signals):
    config = load_config()
    url = config["SUPABASE_URL"].rstrip("/") + "/functions/v1/bookmark-pilot-store"
    payload = json.dumps({"action": "save_focus_signals", "signals": signals}).encode()
    req = urllib.request.Request(url, data=payload, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("x-bookmark-sync-secret", config["SUPABASE_SYNC_SECRET"])
    with urllib.request.urlopen(req, timeout=30) as response:
        body = json.loads(response.read().decode())
        if not body.get("ok"):
            raise RuntimeError(body)

def main():
    project_counts = defaultdict(lambda: defaultdict(int))
    topic_counts = defaultdict(lambda: defaultdict(int))
    scan_codex(project_counts, topic_counts)
    scan_claude(project_counts, topic_counts)
    signals = build_rows("project", project_counts) + build_rows("topic", topic_counts)
    push(signals)
    print(json.dumps({"signals": len(signals), "labels": [row["label"] for row in signals]}))

if __name__ == "__main__":
    main()
