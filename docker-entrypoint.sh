#!/bin/sh
set -eu

: "${DISPLAY:=:99}"
export DISPLAY

Xvfb "$DISPLAY" -screen 0 "${XVFB_SCREEN:-1440x1024x24}" -nolisten tcp &
XVFB_PID=$!

cleanup() {
  kill "$XVFB_PID" 2>/dev/null || true
}
trap cleanup INT TERM

node server.js &
APP_PID=$!

wait "$APP_PID"
STATUS=$?

cleanup
exit "$STATUS"
