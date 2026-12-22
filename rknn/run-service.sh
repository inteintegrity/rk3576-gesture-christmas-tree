#!/usr/bin/env bash
# Start the native RKNN NPU hand service (127.0.0.1:8765).
set -euo pipefail

RKNN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$RKNN_DIR/.." && pwd)"

# RKNN Lite2 locates librknnrt.so under /tmp/lib unless installed system-wide.
mkdir -p /tmp/lib
ln -sfn "$RKNN_DIR/lib/librknnrt.so" /tmp/lib/librknnrt.so
export LD_LIBRARY_PATH="$RKNN_DIR/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export PYTHONUNBUFFERED=1

# Runtime venv: prefer a project-local copy, otherwise reuse the RK3576
# YOLOv8-pose runtime (rknnlite2 2.5.0 + OpenCV + NumPy) already on this board.
PY=""
for candidate in \
  "${RKNN_PYTHON:-}" \
  "$PROJECT_DIR/rknn/runtime/venv/bin/python" \
  "$PROJECT_DIR/../rk3576-yolo-pose/runtime/venv/bin/python" \
  "/home/seeed/Projects/rk3576-yolo-pose/runtime/venv/bin/python"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then PY="$candidate"; break; fi
done
if [ -z "$PY" ]; then
  echo "[rknn] no Python runtime with rknnlite2 found. Set RKNN_PYTHON=/path/to/python (needs rknn-toolkit-lite2 2.5.0, opencv, numpy)." >&2
  exit 1
fi

exec "$PY" "$RKNN_DIR/hand_service.py" "$@"
