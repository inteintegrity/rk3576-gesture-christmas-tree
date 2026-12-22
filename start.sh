#!/usr/bin/env bash
# One-click launcher for the Gesture-Controlled Christmas Tree demo on reComputer RK3576.
# Local kiosk mode uses http://127.0.0.1 (a secure context for getUserMedia) and Chromium.
# LAN=1 serves HTTPS on 0.0.0.0 with a self-signed certificate (browsers require HTTPS for camera off-localhost).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

export PATH="$HOME/.local/node/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js not found. Run ./install.sh first." >&2
  exit 1
fi

PORT="${PORT:-4173}"
QUALITY="${QUALITY:-balanced}"
HUD="${HUD:-1}"
AUTOSTART="${AUTOSTART:-1}"
LAN="${LAN:-0}"
OPEN_BROWSER="${OPEN_BROWSER:-$([ "$LAN" = "1" ] && echo 0 || echo 1)}"
KIOSK="${KIOSK:-1}"
TRACKER="${TRACKER:-rknn}"
REBUILD="${REBUILD:-0}"
REMOTE_DEBUG="${REMOTE_DEBUG:-0}"
DEBUG_PORT="${DEBUG_PORT:-9222}"
KIOSK_DEBUG_PORT="${KIOSK_DEBUG_PORT:-9229}"
EXTRA_QUERY="${EXTRA_QUERY:-}"
RUNTIME_DIR="$ROOT_DIR/.runtime"
PROFILE_DIR="${PROFILE_DIR:-$RUNTIME_DIR/chrome-profile}"

mkdir -p "$RUNTIME_DIR"

if [ ! -f dist/index.html ] || [ "$REBUILD" = "1" ]; then
  echo "[start] building production bundle..."
  npm run build
fi

QUERY="autostart=${AUTOSTART}&hud=${HUD}&quality=${QUALITY}"
if [ "$TRACKER" != "mediapipe" ]; then QUERY="${QUERY}&tracker=${TRACKER}"; fi
if [ -n "$EXTRA_QUERY" ]; then QUERY="${QUERY}&${EXTRA_QUERY}"; fi

# ---- Detect the active Wayland session even from a bare TTY/SSH shell ----
UID_NUM="$(id -u)"
if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "/run/user/${UID_NUM}" ]; then
  export XDG_RUNTIME_DIR="/run/user/${UID_NUM}"
fi
if [ -z "${WAYLAND_DISPLAY:-}" ] && [ -n "${XDG_RUNTIME_DIR:-}" ]; then
  for sock in "$XDG_RUNTIME_DIR"/wayland-*; do
    if [ -S "$sock" ]; then export WAYLAND_DISPLAY="$(basename "$sock")"; break; fi
  done
fi
if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] && [ -S "${XDG_RUNTIME_DIR:-/nonexistent}/bus" ]; then
  export DBUS_SESSION_BUS_ADDRESS="unix:path=${XDG_RUNTIME_DIR}/bus"
fi

# ---- Start static server ----
SERVER_PID=""
CHROME_PID=""
RKNN_PID=""
SERVER_LOG="$RUNTIME_DIR/server.log"
RKNN_LOG="$RUNTIME_DIR/rknn.log"
export RKNN_PORT="${RKNN_PORT:-8765}"
cleanup() {
  if [ -n "$CHROME_PID" ] && kill -0 "$CHROME_PID" 2>/dev/null; then
    kill "$CHROME_PID" 2>/dev/null || true
    wait "$CHROME_PID" 2>/dev/null || true
  fi
  if [ -n "$RKNN_PID" ] && kill -0 "$RKNN_PID" 2>/dev/null; then
    kill "$RKNN_PID" 2>/dev/null || true
    wait "$RKNN_PID" 2>/dev/null || true
  fi
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# ---- Native RKNN NPU helper (optional backend, ?tracker=rknn or TRACKER=rknn) ----
if [ "$TRACKER" = "rknn" ]; then
  echo "[start] starting RKNN NPU hand service on 127.0.0.1:${RKNN_PORT}..."
  env RKNN_PORT="$RKNN_PORT" bash "$ROOT_DIR/rknn/run-service.sh" >"$RKNN_LOG" 2>&1 &
  RKNN_PID=$!
  rknn_ready=0
  for _ in $(seq 1 100); do
    if curl -fsS --max-time 1 "http://127.0.0.1:${RKNN_PORT}/health" >/dev/null 2>&1; then rknn_ready=1; break; fi
    if ! kill -0 "$RKNN_PID" 2>/dev/null; then break; fi
    sleep 0.2
  done
  if [ "$rknn_ready" != "1" ]; then
    echo "[start] RKNN service failed to start. Log ($RKNN_LOG):" >&2
    tail -20 "$RKNN_LOG" >&2 || true
    echo "[start] hint: run 'TRACKER=mediapipe ./start.sh' to use the CPU MediaPipe backend." >&2
    exit 1
  fi
  echo "[start] RKNN NPU service ready (palm core0 + landmark core1)."
fi

if [ "$LAN" = "1" ] || [ "${HTTPS:-0}" = "1" ]; then
  CERT_DIR="${CERT_DIR:-$RUNTIME_DIR/certs}"
  CERT_FILE="$CERT_DIR/cert.pem"
  KEY_FILE="$CERT_DIR/key.pem"
  if [ ! -s "$CERT_FILE" ] || [ ! -s "$KEY_FILE" ]; then
    CERT_DIR="$CERT_DIR" bash "$ROOT_DIR/scripts/gen-cert.sh"
  fi
  node scripts/serve.mjs --https --host 0.0.0.0 --port "$PORT" --cert "$CERT_FILE" --key "$KEY_FILE" >"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  SCHEME="https"
  LOCAL_URL="https://127.0.0.1:${PORT}/?${QUERY}"
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  if [ -z "$LAN_IP" ]; then
    LAN_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)"
  fi
  if [ -n "$LAN_IP" ]; then
    LAN_URL="https://${LAN_IP}:${PORT}/?${QUERY}"
  else
    LAN_URL="https://<board-ip>:${PORT}/?${QUERY}"
  fi
  READY_URL="https://127.0.0.1:${PORT}/__health"
  CURL_TLS="-k"
else
  node scripts/serve.mjs --host 127.0.0.1 --port "$PORT" >"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  SCHEME="http"
  LOCAL_URL="http://127.0.0.1:${PORT}/?${QUERY}"
  LAN_URL=""
  READY_URL="http://127.0.0.1:${PORT}/__health"
  CURL_TLS=""
fi

ready=0
for _ in $(seq 1 50); do
  if curl -fsS $CURL_TLS --max-time 1 "$READY_URL" >/dev/null 2>&1; then ready=1; break; fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then break; fi
  sleep 0.2
done
if [ "$ready" != "1" ]; then
  echo "[start] server failed to start. Log:" >&2
  cat "$SERVER_LOG" >&2 || true
  exit 1
fi

echo "[start] profile=${QUALITY} hud=${HUD} autostart=${AUTOSTART} tracker=${TRACKER}"
if [ "$LAN" = "1" ]; then
  echo "[start] local (self-signed): ${LOCAL_URL}"
  echo "[start] LAN URL:             ${LAN_URL}"
  echo "[start] On LAN clients: open the HTTPS URL, accept the certificate warning, click Start Magic, allow camera."
fi

if [ "$OPEN_BROWSER" != "1" ]; then
  echo "[start] serving only (OPEN_BROWSER=${OPEN_BROWSER}). Press Ctrl+C to stop."
  wait "$SERVER_PID"
  exit 0
fi

if ! command -v chromium >/dev/null 2>&1; then
  echo "[start] Chromium not found. Install chromium or open ${LOCAL_URL} manually in a Chromium browser." >&2
  exit 1
fi

# ---- Launch Chromium kiosk ----
CHROME_ARGS=(
  "--user-data-dir=${PROFILE_DIR}"
  "--no-first-run"
  "--no-default-browser-check"
  "--no-proxy-server"
  "--disable-extensions"
  "--disable-background-networking"
  "--disable-sync"
  "--disable-default-apps"
  "--disable-component-update"
  "--use-fake-ui-for-media-stream"
  "--autoplay-policy=no-user-gesture-required"
  "--ignore-gpu-blocklist"
  "--enable-gpu"
  "--enable-zero-copy"
  "--window-size=1280,800"
  "--app=${LOCAL_URL}"
)
if [ "${SCHEME}" = "https" ]; then
  # Only for the local kiosk window connecting to our own self-signed localhost cert.
  CHROME_ARGS+=("--ignore-certificate-errors")
fi
# The kiosk enters fullscreen through the Fullscreen API (see helper below),
# NOT through --start-fullscreen. With --start-fullscreen Chromium's
# document.fullscreenElement is null, so the in-app F key could never return to
# a window. The CDP port is localhost-only and is also used by soak-test.mjs.
FS_PORT=""
if [ "$REMOTE_DEBUG" = "1" ]; then
  FS_PORT="$DEBUG_PORT"
  CHROME_ARGS+=("--remote-debugging-port=${DEBUG_PORT}" "--remote-allow-origins=*")
elif [ "$KIOSK" = "1" ]; then
  FS_PORT="$KIOSK_DEBUG_PORT"
  CHROME_ARGS+=("--remote-debugging-port=${KIOSK_DEBUG_PORT}" "--remote-allow-origins=*")
fi
if [ -n "${WAYLAND_DISPLAY:-}" ] && [ -S "${XDG_RUNTIME_DIR}/${WAYLAND_DISPLAY}" ]; then
  CHROME_ARGS+=("--ozone-platform=wayland")
fi

echo "[start] launching Chromium: ${LOCAL_URL}"
chromium "${CHROME_ARGS[@]}" >"$RUNTIME_DIR/chromium.log" 2>&1 &
CHROME_PID=$!

if [ "$KIOSK" = "1" ]; then
  if node scripts/enter-kiosk-fullscreen.mjs --port "$FS_PORT" --timeout 20000; then
    :
  else
    echo "[start] warning: auto-fullscreen failed; the window is open windowed. Press F to enter fullscreen." >&2
  fi
fi

set +e
wait "$CHROME_PID"
CHROME_STATUS=$?
CHROME_PID=""
set -e
echo "[start] Chromium exited with status ${CHROME_STATUS}"
exit "$CHROME_STATUS"
