#!/bin/zsh
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE_BIN="$(command -v node || true)"
LABEL="com.fredagslunch.poll"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$PLIST_DIR/$LABEL.plist"
LOG_DIR="$PROJECT_DIR/.data"
START_WEEKDAY=5
START_HOUR=10
START_MINUTE=00

if [[ -z "$NODE_BIN" ]]; then
  print -u2 "Node.js is not on PATH; install Node.js before setting up the schedule."
  exit 1
fi

if [[ ! -f "$PROJECT_DIR/.env" ]]; then
  print -u2 "Missing $PROJECT_DIR/.env. Configure Slack credentials and scheduled poll settings first."
  exit 1
fi

for setting in SCHEDULED_POLL_CHANNEL_ID SCHEDULED_POLL_OWNER_ID; do
  if ! grep -Eq "^${setting}=.+$" "$PROJECT_DIR/.env"; then
    print -u2 "Missing $setting in $PROJECT_DIR/.env."
    exit 1
  fi
done

mkdir -p "$PLIST_DIR" "$LOG_DIR"
cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$PROJECT_DIR/src/index.js</string>
    <string>--scheduled-run</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$PROJECT_DIR</string>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Weekday</key>
    <integer>$START_WEEKDAY</integer>
    <key>Hour</key>
    <integer>$START_HOUR</integer>
    <key>Minute</key>
    <integer>$START_MINUTE</integer>
  </dict>
  <key>RunAtLoad</key>
  <false/>
  <key>KeepAlive</key>
  <false/>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/scheduled-poll.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/scheduled-poll.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$(id -u)" "$PLIST_PATH"
printf 'Installed %s: starts the scheduled poll Friday at %02d:%02d; closes at the configured time and stops after results post.\n' "$LABEL" "$START_HOUR" "$START_MINUTE"
print "Logs: $LOG_DIR/scheduled-poll.log"
