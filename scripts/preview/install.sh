#!/bin/bash
# Installs or updates the preview service on this Mac from this checkout. Safe to run again.
# It never prints or stores a credential: config.json only says where the testing server keeps them.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$HOME/.synerlink-preview"
label=com.horus.synerlink-preview
plist="$HOME/Library/LaunchAgents/$label.plist"
node="${PREVIEW_NODE:-/opt/homebrew/bin/node}"

# Reinstalling closes the running preview and its link: somebody may be looking at it.
if [ "${1:-}" != "--force" ] && lsof -nP -iTCP:3460 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "A preview is running. Ask its owner, or use --force."; exit 1
fi

mkdir -p "$base/tool" "$base/logs" "$base/bin"
chmod 700 "$base"
[ -f "$base/config.json" ] || { echo "Missing $base/config.json (see config.example.json)"; exit 1; }
chmod 600 "$base/config.json"
for f in broker.mjs cli.mjs front-proxy.mjs session-token.mjs sql-gateway.mjs dbconfig.preview.js app.sb; do
  cp "$here/$f" "$base/tool/$f"
done
if [ ! -d "$base/tool/node_modules/playwright-core" ]; then
  echo '{"name":"synerlink-preview","private":true,"type":"module"}' > "$base/tool/package.json"
  (cd "$base/tool" && npm install --no-audit --no-fund --ignore-scripts playwright-core@1.63.0 >/dev/null)
fi
# dbconfig.preview.js is copied into the app, not loaded from here, so "type": "module" is fine.
printf '#!/bin/bash\nexec "%s" "%s/tool/cli.mjs" "$@"\n' "$node" "$base" > "$base/bin/synerlink-preview"
chmod 755 "$base/bin/synerlink-preview"

cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>$node</string><string>$base/tool/broker.mjs</string></array>
  <key>EnvironmentVariables</key><dict><key>HOME</key><string>$HOME</string><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ExitTimeOut</key><integer>20</integer>
  <key>StandardOutPath</key><string>$base/logs/service.log</string>
  <key>StandardErrorPath</key><string>$base/logs/service.log</string>
</dict></plist>
PLIST
domain="gui/$(id -u)"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label" || true
  for _ in $(seq 1 30); do launchctl print "$domain/$label" >/dev/null 2>&1 || break; sleep 1; done
fi
launchctl bootstrap "$domain" "$plist"
echo "Installed. Command: $base/bin/synerlink-preview"
