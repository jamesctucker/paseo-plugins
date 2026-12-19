#!/bin/sh
# Local build. The plugin only uses the companion if the owner installs it.
set -eu
dest="${1:-$HOME/Applications}/Agent Board Reminders.app"
if [ -e "$dest" ]; then
  echo "Already installed at $dest" >&2
  exit 1
fi
mkdir -p "$dest/Contents/MacOS"
cat >"$dest/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>dev.agentboard.reminders</string>
  <key>CFBundleName</key><string>Agent Board Reminders</string>
  <key>CFBundleExecutable</key><string>AgentBoardReminders</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
  <key>NSRemindersFullAccessUsageDescription</key><string>Agent Board reads your lists so you can choose reminders to copy into Backlog. It never changes your reminders.</string>
  <key>NSRemindersUsageDescription</key><string>Choose reminders to copy into Agent Board.</string>
</dict>
</plist>
PLIST
/usr/bin/swiftc -O -target "$(uname -m)-apple-macos14.0" "$(dirname "$0")/AgentBoardReminders.swift" -o "$dest/Contents/MacOS/AgentBoardReminders"
/usr/bin/codesign -s - "$dest"
