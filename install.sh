#!/usr/bin/env bash
# One-shot dependency installer for the Gesture-Controlled Christmas Tree demo.
# Target: Seeed reComputer RK3576 (aarch64 Linux). Also works on other Linux ARM64/x64 hosts.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

NODE_VERSION="${NODE_VERSION:-v22.14.0}"
NODE_DIR="${NODE_DIR:-$HOME/.local/node}"
export PATH="$NODE_DIR/bin:$PATH"

echo "== System check =="
uname -srm
if [ -f /etc/os-release ]; then . /etc/os-release; echo "OS: ${PRETTY_NAME:-unknown}"; fi
if command -v eglinfo >/dev/null 2>&1; then
  eglinfo -B 2>/dev/null | grep -m1 -E "OpenGL ES profile renderer" || true
fi
echo "Chromium: $(command -v chromium || command -v chromium-browser || echo 'NOT FOUND')"
if command -v v4l2-ctl >/dev/null 2>&1; then
  v4l2-ctl --list-devices 2>/dev/null | head -8 || true
else
  ls -l /dev/video* 2>/dev/null || echo "No /dev/video* found (connect a USB camera before starting)"
fi

echo "== Node.js =="
need_node=1
if command -v node >/dev/null 2>&1; then
  major="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
  if [ "$major" -ge 18 ]; then need_node=0; echo "Using $(command -v node) ($(node -v))"; fi
fi
if [ "$need_node" = "1" ]; then
  case "$(uname -m)" in
    aarch64|arm64) node_arch="arm64" ;;
    x86_64|amd64) node_arch="x64" ;;
    *) echo "Unsupported architecture: $(uname -m). Install Node.js 18+ manually." >&2; exit 1 ;;
  esac
  mkdir -p "$NODE_DIR"
  tarball="$NODE_DIR/node.tar.xz"
  url="https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-${node_arch}.tar.xz"
  echo "Downloading $url"
  curl --http1.1 -fL --retry 5 --retry-all-errors --connect-timeout 20 -o "$tarball" "$url"
  tar -xJf "$tarball" --strip-components=1 -C "$NODE_DIR"
  rm -f "$tarball"
  echo "Installed Node $(node -v) into $NODE_DIR"
fi
echo "npm: $(npm -v)"

echo "== JavaScript dependencies =="
if [ ! -d node_modules ] || [ "${CLEAN_INSTALL:-0}" = "1" ]; then
  if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
else
  npm install --no-audit --no-fund
fi

echo "== Vendor offline assets =="
npm run vendor

echo "== Unit tests =="
npm test

echo "== Production build (typecheck + Vite) =="
npm run build

echo "== Local asset verification =="
for f in \
  dist/index.html \
  dist/env/venice_sunset_1k.hdr \
  dist/mediapipe/hands/hands.js \
  dist/mediapipe/hands/hands.binarypb \
  dist/mediapipe/hands/hands_solution_simd_wasm_bin.wasm \
  dist/mediapipe/hands/hands_solution_packed_assets.data \
  dist/mediapipe/hands/hand_landmark_lite.tflite; do
  if [ -s "$f" ]; then echo "  OK  $f"; else echo "  MISSING  $f" >&2; exit 1; fi
done

echo "== RKNN NPU assets (default backend) =="
for f in rknn/lib/librknnrt.so rknn/models/palm_detection_full.rknn rknn/models/hand_landmark_lite.rknn; do
  if [ -s "$f" ]; then echo "  OK  $f"; else echo "  MISSING  $f (RKNN backend cannot start; use TRACKER=mediapipe)" >&2; fi
done
RKNN_PY=""
for cand in rknn/runtime/venv/bin/python ../rk3576-yolo-pose/runtime/venv/bin/python; do
  if [ -x "$cand" ]; then RKNN_PY="$cand"; break; fi
done
if [ -n "$RKNN_PY" ]; then
  echo "  OK  RKNN runtime Python: $RKNN_PY"
else
  echo "  WARN no Python runtime with rknn-toolkit-lite2 found; set RKNN_PYTHON or use TRACKER=mediapipe" >&2
fi

cat <<'EOF'

Installation complete.

Run:
  ./start.sh                     # default RKNN NPU backend + native camera, kiosk fullscreen
  TRACKER=mediapipe ./start.sh   # CPU MediaPipe Hands fallback (browser getUserMedia)
  HUD=0 ./start.sh               # clean promo mode (press H to show HUD again)
  QUALITY=ultra ./start.sh       # 3000 particles, full render scale, Bloom 1.35
  LAN=1 ./start.sh               # HTTPS server for LAN browsers
  REBUILD=1 ./start.sh           # rebuild before launching

Keyboard inside the app: F = fullscreen on/off, H = hide/show debug HUD, 1-4 = quality profiles.
EOF
