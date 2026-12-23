#!/bin/sh
# Starts StormWindow and shares it with your tailnet over HTTPS (phones need HTTPS for GPS).
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8787}"
export PORT
[ -d node_modules/maplibre-gl ] || npm install --no-audit --no-fund
TS=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)

# Keep trying to share until it works, so turning Tailscale on or enabling Serve later just works.
share() {
  LOG=$(mktemp); LAST=
  while kill -0 "$1" 2>/dev/null; do
    if "$TS" status >/dev/null 2>&1; then
      # Unless Serve is enabled this waits forever, so give it 10 seconds.
      "$TS" serve --bg "$PORT" >"$LOG" 2>&1 </dev/null & SP=$!
      for i in 1 2 3 4 5 6 7 8 9 10; do kill -0 $SP 2>/dev/null || break; sleep 1; done
      kill $SP 2>/dev/null; wait $SP 2>/dev/null
      URL=$("$TS" serve status 2>/dev/null | grep -oE 'https://[^ ]+\.ts\.net' | head -1)
      if [ -n "$URL" ]; then echo "On your phone (Tailscale on): $URL"; break; fi
      MSG=$(cat "$LOG")
    else MSG="Tailscale is off, so your phone can't reach this yet."; fi
    KEY=$(echo "$MSG" | head -2)
    [ "$KEY" = "$LAST" ] || echo "$MSG"
    LAST=$KEY; sleep 15
  done
  rm -f "$LOG"
}
share $$ &
# Keep the Mac awake while the server runs. Leave the lid open.
exec caffeinate -ims node server.js
