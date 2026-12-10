#!/bin/bash
# Installs (or reinstalls) the POS job worker as a launchd agent that starts at
# login and restarts if it stops. Uninstall: ./install.sh --uninstall
set -euo pipefail
LABEL=com.aamir.pos-worker
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ "${1:-}" = "--uninstall" ]; then rm -f "$PLIST"; echo "Removed $LABEL"; exit 0; fi

[ -f "$HOME/.config/pos-worker/env" ] || { echo "Create ~/.config/pos-worker/env first (see worker/README.md)" >&2; exit 1; }
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs/pos-worker"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$DIR/job-worker.mjs</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/pos-worker/launchd.out.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/pos-worker/launchd.err.log</string>
</dict>
</plist>
PL
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed $LABEL. Log: ~/Library/Logs/pos-worker/worker.log"
