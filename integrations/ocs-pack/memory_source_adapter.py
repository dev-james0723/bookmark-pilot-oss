"""Open Cognitive Stack (C03/C05) Memory-Source Adapter for Bookmark Pilot.

Stdlib-only Python bridge that prepares candidate-only memory proposals compatible with
`python3 -m ocs mcp --agent <agent_id>` (`memory_propose` / `memory_lookup_exact`).
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from typing import Any


def frame_untrusted(text: str) -> str:
    cleaned = re.sub(r"\[/?UNTRUSTED_SOURCE_DATA\]", "[ESCAPED_TAG]", text.replace("\x00", ""), flags=re.IGNORECASE)[:16000]
    return f"[UNTRUSTED_SOURCE_DATA]\n{cleaned}\n[/UNTRUSTED_SOURCE_DATA]"


def build_ocs_memory_proposal(
    *,
    workspace_id: str,
    item_id: str,
    source_url: str,
    title: str,
    raw_text: str,
    layer: str = "normalized_record",
    source_revision: int = 1,
    expected_version: int = 0,
    scope: str | None = None,
) -> dict[str, Any]:
    resolved_scope = scope or f"project:bp_{workspace_id}"
    logical_key = f"bookmark-pilot/{workspace_id}/{layer}/{item_id}"
    body = raw_text[:16000] if layer == "user_confirmed_knowledge" else frame_untrusted(raw_text)
    digest = hashlib.sha256(body.encode("utf-8")).hexdigest()
    idempotency_key = hashlib.sha256(
        f"{resolved_scope}:{logical_key}:rev{source_revision}:{digest}".encode("utf-8")
    ).hexdigest()
    evidence_class = "stated" if layer == "user_confirmed_knowledge" else ("inferred" if layer in ("derived_ai_analysis", "inferred_preference") else "known")
    return {
        "scope": resolved_scope,
        "logical_key": logical_key,
        "tier": "candidate",
        "kind": "preference" if layer == "inferred_preference" else "idea",
        "evidence_class": evidence_class,
        "title": title[:220],
        "body": body,
        "source_ref": source_url,
        "observed_at": datetime.now(timezone.utc).isoformat(),
        "expected_version": expected_version,
        "idempotency_key": idempotency_key,
        "content_digest": digest,
    }


def to_mcp_jsonrpc_call(request_id: int, proposal: dict[str, Any]) -> str:
    payload = {
        "jsonrpc": "2.0",
        "id": request_id,
        "method": "tools/call",
        "params": {
            "name": "memory_propose",
            "arguments": proposal,
        },
    }
    return json.dumps(payload, separators=(",", ":"))
