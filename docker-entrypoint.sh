#!/bin/sh
set -eu

: "${DISPLAY:=:99}"
export DISPLAY
# Numeric display id (e.g. ":99" -> "99") used for lock/socket cleanup.
DISPLAY_NUM="${DISPLAY#*:}"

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

# --- Drop root -------------------------------------------------------------------
# Everything below runs as the unprivileged "zelon" user. Data written by older
# versions (as root) is handed over first so nothing is lost.
RUN_AS=""
if [ "$(id -u)" = "0" ] && id zelon >/dev/null 2>&1; then
  mkdir -p /app/data
  chown -R zelon:zelon /app/data 2>/dev/null || true
  # X11 socket directory must exist (sticky, world-writable) before Xvfb drops root.
  mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
  RUN_AS="setpriv --reuid=zelon --regid=zelon --init-groups --inh-caps=-all"
  export HOME=/home/zelon
fi

# --- Idempotent Xvfb startup -------------------------------------------------
# `restart: unless-stopped` restarts the SAME container, so /tmp (and any prior
# Xvfb) survives across restarts. A stale /tmp/.X{N}-lock or a leftover Xvfb
# process makes Xvfb fail with "Server is already active for display N".
# Clean that up first. Xvfb is only needed for browser sign-in / cookie refresh,
# so a failure here must NOT crash the router — log a warning and continue.

# Kill any Xvfb still bound to this display from a previous start, then drop
# the stale lock and socket so a fresh instance can bind the display.
if command -v pkill >/dev/null 2>&1; then
  pkill -f "Xvfb .*${DISPLAY}" 2>/dev/null || true
  sleep 0.3
fi
rm -f "/tmp/.X${DISPLAY_NUM}-lock" 2>/dev/null || true
rm -f "/tmp/.X11-unix/X${DISPLAY_NUM}" 2>/dev/null || true

XVFB_PID=""
start_xvfb() {
  $RUN_AS Xvfb "$DISPLAY" -screen 0 "${XVFB_SCREEN:-1440x1024x24}" -nolisten tcp &
  XVFB_PID=$!
}

if command -v Xvfb >/dev/null 2>&1; then
  start_xvfb
  # Wait up to ~5s for Xvfb to actually come up.
  i=0
  while [ "$i" -lt 25 ]; do
    if ! kill -0 "$XVFB_PID" 2>/dev/null; then
      break
    fi
    # Ready when the lock file exists and the process is alive.
    if [ -e "/tmp/.X${DISPLAY_NUM}-lock" ]; then
      break
    fi
    i=$((i + 1))
    sleep 0.2
  done
  if kill -0 "$XVFB_PID" 2>/dev/null; then
    echo "[entrypoint] Xvfb ready on display ${DISPLAY}"
  else
    echo "[entrypoint] WARNING: Xvfb did not start (display ${DISPLAY})." >&2
    echo "[entrypoint] The router still works, but browser sign-in / cookie refresh will be unavailable." >&2
    XVFB_PID=""
  fi
else
  echo "[entrypoint] WARNING: Xvfb not installed — browser sign-in / cookie refresh will be unavailable." >&2
fi

cleanup() {
  if [ -n "${XVFB_PID}" ]; then
    kill "$XVFB_PID" 2>/dev/null || true
  fi
}
trap cleanup INT TERM

$RUN_AS node server.js &
APP_PID=$!

wait "$APP_PID"
STATUS=$?

cleanup
exit "$STATUS"
