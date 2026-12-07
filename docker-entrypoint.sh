#!/bin/sh
set -eu

: "${DISPLAY:=:99}"
export DISPLAY

# Ensure a usable browser is available before the sign-in window or cookie
# refresh is needed. The base image already ships chromium; if it was removed
# or BROWSER_PATH points elsewhere, try to install it so headless login works.
ensure_browser() {
  candidate="${BROWSER_PATH:-/usr/bin/chromium}"
  if [ -x "$candidate" ] || command -v "$candidate" >/dev/null 2>&1; then
    echo "[entrypoint] Browser found: $candidate"
    return 0
  fi
  echo "[entrypoint] No browser at $candidate — attempting to install chromium..."
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -y >/dev/null 2>&1 || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      chromium xvfb fonts-liberation >/dev/null 2>&1 || \
      apt-get install -y --no-install-recommends chromium xvfb >/dev/null 2>&1 || true
  fi
  if command -v chromium >/dev/null 2>&1 && [ ! -e /usr/bin/chromium ]; then
    ln -s "$(command -v chromium)" /usr/bin/chromium 2>/dev/null || true
  fi
  if [ ! -x "/usr/bin/chromium" ] && ! command -v "/usr/bin/chromium" >/dev/null 2>&1; then
    echo "[entrypoint] WARNING: chromium still missing — browser login / cookie refresh will fail." >&2
    return 0
  fi
  echo "[entrypoint] chromium ready: $(command -v chromium || echo /usr/bin/chromium)"
}
ensure_browser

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
