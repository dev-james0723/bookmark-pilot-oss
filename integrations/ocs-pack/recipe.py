"""Open Cognitive Stack Composer Recipe for Bookmark Pilot (Python >= 3.9 stdlib only).

Implements the frozen v1 `ocs.composer.recipe.Recipe` contract:
  detect(ctx) -> plan(ctx, detected) -> apply(ctx, plan) -> verify(ctx) -> rollback(ctx)

Never calls sudo, never pipes remote scripts to a shell, never overwrites existing user config without backup.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any


class BookmarkPilotRecipe:
    id = "pack.bookmark-pilot"
    title = "Bookmark Pilot Open Source Edition"
    why = "Local-first personal bookmark & collection intelligence connected to Obsidian and Shared Brain."
    brick = "packs"
    required = False
    depends_on = ["runtime.python"]
    platforms = {"darwin", "linux", "win32"}

    def __init__(self, repo_root: Path | None = None) -> None:
        self.repo_root = repo_root or Path(__file__).resolve().parents[2]

    def detect(self, ctx: Any) -> dict[str, Any]:
        node_bin = shutil.which("node")
        node_version = None
        if node_bin:
            proc = subprocess.run([node_bin, "--version"], capture_output=True, text=True, timeout=10)
            if proc.returncode == 0:
                node_version = proc.stdout.strip()
        env_file = self.repo_root / ".env.local"
        pkg_file = self.repo_root / "package.json"
        present = pkg_file.exists() and bool(node_bin)
        return {
            "present": present,
            "version": node_version,
            "path": str(self.repo_root),
            "healthy": present and env_file.exists(),
            "notes": [
                f"node={node_version or 'missing'}",
                f"env_local={'present' if env_file.exists() else 'missing'}",
            ],
        }

    def plan(self, ctx: Any, detected: dict[str, Any]) -> dict[str, Any]:
        if not detected.get("present"):
            return {
                "action": "unsupported",
                "changes": [],
                "approvals": [],
                "source": None,
                "disk_bytes": 0,
                "reason": "Node.js >= 22 is required for Bookmark Pilot.",
            }
        if detected.get("healthy"):
            return {
                "action": "reuse",
                "changes": [],
                "approvals": [],
                "source": None,
                "disk_bytes": 0,
                "reason": "Existing Bookmark Pilot configuration detected; preserving without overwrite.",
            }
        return {
            "action": "configure",
            "changes": [
                {
                    "op": "write_config",
                    "target": str(self.repo_root / ".env.local"),
                    "detail": "Initialize standalone local-first Bookmark Pilot configuration (source_only Shared Brain default).",
                }
            ],
            "approvals": [],
            "source": None,
            "disk_bytes": 4096,
            "reason": "Create standalone local-first .env.local without touching existing files.",
        }

    def apply(self, ctx: Any, plan: dict[str, Any]) -> dict[str, Any]:
        if plan.get("action") in ("reuse", "skip", "unsupported"):
            return {"ok": True, "action": plan.get("action"), "backup_path": None}
        env_file = self.repo_root / ".env.local"
        backup_path = None
        if env_file.exists():
            backup_path = str(self.repo_root / f".env.local.bak.{os.getpid()}")
            shutil.copy2(env_file, backup_path)
        else:
            token_key = base64.b64encode(os.urandom(32)).decode("ascii")
            env_file.write_text(
                "\n".join(
                    [
                        "BOOKMARK_PILOT_AUTH_MODE=local",
                        "BOOKMARK_PILOT_DISPLAY_NAME=Personal Library",
                        "APP_URL=http://localhost:3000",
                        f"TOKEN_ENCRYPTION_KEY={token_key}",
                        "BOOKMARK_AI_PROVIDER=none",
                        "OCS_SHARED_BRAIN_MODE=source_only",
                        "",
                    ]
                ),
                encoding="utf-8",
            )
            os.chmod(env_file, 0o600)
        return {"ok": True, "action": "configure", "backup_path": backup_path}

    def verify(self, ctx: Any) -> dict[str, Any]:
        manifest_path = self.repo_root / "integrations" / "ocs-pack" / "manifest.json"
        env_file = self.repo_root / ".env.local"
        manifest_ok = False
        manifest_version = None
        if manifest_path.exists():
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest_ok = data.get("pack_id") == "pack.bookmark-pilot"
            manifest_version = data.get("version")
        ok = manifest_ok and env_file.exists()
        return {
            "ok": ok,
            "observed": {
                "manifest_ok": manifest_ok,
                "version": manifest_version,
                "env_local_present": env_file.exists(),
            },
            "detail": "Bookmark Pilot pack manifest and local configuration verified." if ok else "Missing manifest or .env.local.",
        }

    def rollback(self, ctx: Any) -> dict[str, Any]:
        return {"ok": True, "detail": "No destructive changes made; existing user data preserved."}
