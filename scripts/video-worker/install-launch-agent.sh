#!/usr/bin/env bash
set -euo pipefail

# Installs the local video-worker secret + a launchd job that runs
# scripts/video-worker/run-once.mjs every 15 minutes while this Mac is
# online/awake. See .superpowers/sdd/watch-it-video-analysis/task-8-brief.md.

DRY_RUN=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

VERCEL_PROJECT="${VERCEL_PROJECT:-bookmark-pilot}"
VERCEL_SCOPE="${VERCEL_SCOPE:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_ONCE_PATH="$SCRIPT_DIR/run-once.mjs"

CONFIG_DIR="$HOME/.config/bookmark-pilot"
CONFIG_FILE="$CONFIG_DIR/video-worker.env"
LOG_DIR="$HOME/Library/Logs/BookmarkPilot"
OUT_LOG="$LOG_DIR/video-worker.log"
ERR_LOG="$LOG_DIR/video-worker.err.log"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
LABEL="com.bookmark-pilot.video-worker"
PLIST_FILE="$LAUNCH_AGENTS_DIR/$LABEL.plist"

NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "error: node not found on PATH; cannot install launch agent" >&2
  exit 1
fi

if [[ ! -f "$RUN_ONCE_PATH" ]]; then
  echo "error: run-once.mjs not found at $RUN_ONCE_PATH" >&2
  exit 1
fi

# Reuse an existing secret from local config rather than rotating it.
EXISTING_SECRET=""
if [[ -f "$CONFIG_FILE" ]]; then
  EXISTING_SECRET="$(grep -m1 '^VIDEO_WORKER_SECRET=' "$CONFIG_FILE" | cut -d'=' -f2- || true)"
fi

if [[ -n "$EXISTING_SECRET" ]]; then
  SECRET="$EXISTING_SECRET"
  SECRET_SOURCE="existing"
else
  SECRET="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")"
  SECRET_SOURCE="generated"
fi

echo "Planned actions:"
echo "  node binary:        $NODE_BIN"
echo "  run-once.mjs:       $RUN_ONCE_PATH"
echo "  config dir:         $CONFIG_DIR"
echo "  config file:        $CONFIG_FILE (chmod 600, secret: $SECRET_SOURCE)"
echo "  log dir:            $LOG_DIR"
echo "  stdout log:         $OUT_LOG"
echo "  stderr log:         $ERR_LOG"
echo "  launch agents dir:  $LAUNCH_AGENTS_DIR"
echo "  plist file:         $PLIST_FILE"
echo "  StartInterval=900"
echo "  Vercel target:      project=$VERCEL_PROJECT scope=$VERCEL_SCOPE environment=production var=VIDEO_WORKER_SECRET (sensitive)"

if [[ "$DRY_RUN" == "true" ]]; then
  echo "Dry run: no files written, no Vercel changes, no launchd changes."
  exit 0
fi

mkdir -p "$CONFIG_DIR"
mkdir -p "$LOG_DIR"

cat > "$CONFIG_FILE" <<EOF
BOOKMARK_PILOT_URL=http://localhost:3000
VIDEO_WORKER_SECRET=$SECRET
VIDEO_WORKER_BATCH_SIZE=2
VIDEO_WORKER_KEEP_RUNS=0
EOF
chmod 600 "$CONFIG_FILE"

printf '%s' "$SECRET" | vercel env add VIDEO_WORKER_SECRET production \
  --sensitive --force --yes \
  --project "$VERCEL_PROJECT" --scope "$VERCEL_SCOPE" >/dev/null

cat > "$PLIST_FILE" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$RUN_ONCE_PATH</string>
  </array>
  <key>StartInterval</key>
  <integer>900</integer>
  <key>StandardOutPath</key>
  <string>$OUT_LOG</string>
  <key>StandardErrorPath</key>
  <string>$ERR_LOG</string>
  <key>RunAtLoad</key>
  <false/>
</dict>
</plist>
EOF

if launchctl print "gui/$UID/$LABEL" >/dev/null 2>&1; then
  launchctl bootout "gui/$UID/$LABEL" >/dev/null 2>&1 || true
fi

launchctl bootstrap "gui/$UID" "$PLIST_FILE"
launchctl kickstart -k "gui/$UID/$LABEL"

echo "Installed and started $LABEL (interval 900s)."
