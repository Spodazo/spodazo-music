#!/usr/bin/env bash
# Install the daily live backup. It runs at 2:15am while this Mac is logged in.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOME_DIR="${HOME:?}"
PLIST="$HOME_DIR/Library/LaunchAgents/com.spodazo.music-backup.plist"
LOG_DIR="$HOME_DIR/Library/Logs/Spodazo Music"
NODE_BIN="$(command -v node || true)"
RAILWAY_BIN="$(command -v railway || true)"

if [[ -z "$RAILWAY_BIN" ]]; then
  echo "Install the Railway CLI and sign in before installing backups." >&2
  exit 1
fi

mkdir -p "$HOME_DIR/Library/LaunchAgents" "$LOG_DIR"
chmod +x "$ROOT/scripts/backup-live.sh"

# LaunchAgent gets a small PATH. Keep the CLIs this script needs.
PATH_VALUE="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
if [[ -n "$NODE_BIN" ]]; then
  PATH_VALUE="$(dirname "$NODE_BIN"):$PATH_VALUE"
fi
PATH_VALUE="$(dirname "$RAILWAY_BIN"):$PATH_VALUE"

cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.spodazo.music-backup</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$ROOT/scripts/backup-live.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$PATH_VALUE</string>
    <key>HOME</key>
    <string>$HOME_DIR</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>2</integer>
    <key>Minute</key>
    <integer>15</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/backup.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/backup.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/com.spodazo.music-backup" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl enable "gui/$(id -u)/com.spodazo.music-backup"
echo "Daily backup installed: $PLIST"
