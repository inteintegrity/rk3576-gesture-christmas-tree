#!/usr/bin/env python3
"""Native RKNN NPU hand tracking service (RK3576 / RKNPU2).

Default mode: this service OWNS the USB camera (V4L2 via OpenCV), runs palm
detection on NPU core 0 and 21-point landmarks on NPU core 1 continuously, and
exposes:
  GET  /health       -> models + camera + live stats (ok=false until ready)
  GET  /state        -> latest landmarks JSON (polled by the browser overlay)
  GET  /stream.mjpg  -> MJPEG camera preview
  POST /infer        -> optional single-frame inference (debug / --no-camera)

The page therefore never captures frames, calls getImageData or uploads RGBA;
only a tiny /state JSON is polled. Model inference stays on RKNN/RKNPU2.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Optional

import cv2
import numpy as np

from hand_pipeline import HandRKNN

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_PALM = os.path.join(HERE, "models", "palm_detection_full.rknn")
DEFAULT_LANDMARK = os.path.join(HERE, "models", "hand_landmark_lite.rknn")
MAX_BODY_BYTES = 4 * 1024 * 1024

STATE = {
    "hand": None,
    "lock": threading.Lock(),
    "requests": 0,
    "errors": 0,
    "last_infer_ms": 0.0,
    "started_at": time.time(),
}

CAMERA_INFO = {
    "enabled": False,
    "opened": False,
    "running": False,
    "error": None,
    "device": None,
    "width": 0,
    "height": 0,
    "frames": 0,
    "read_errors": 0,
    "capture_fps": 0.0,
    "fps": 0.0,
}

FRAME_COND = threading.Condition()
FRAME = {
    "seq": 0,
    "ok": False,
    "hand_present": False,
    "landmarks": None,
    "handedness": None,
    "hand_score": 0.0,
    "palm_score": 0.0,
    "infer_ms": 0.0,
    "palm_ms": 0.0,
    "landmark_ms": 0.0,
    "preprocess_ms": 0.0,
    "wall_ms": 0.0,
    "tracked": False,
    "fps": 0.0,
    "frame_size": [0, 0],
    "timestamp_ms": 0,
}
LATEST_JPEG: Optional[bytes] = None
JPEG_SEQ = 0


class CameraWorker(threading.Thread):
    """Owns V4L2 capture + NPU inference loop; publishes FRAME and JPEG snapshots."""

    def __init__(self, hand: HandRKNN, camera, width: int, height: int, fps: int,
                 preview_fps: float, jpeg_quality: int):
        super().__init__(daemon=True, name="rknn-camera")
        self.hand = hand
        self.camera = camera
        self.width = width
        self.height = height
        self.fps = fps
        self.preview_interval = 1.0 / max(1.0, preview_fps)
        self.jpeg_quality = jpeg_quality
        self.cap: Optional[cv2.VideoCapture] = None
        self.running = False
        self._fps_start = time.perf_counter()
        self._fps_count = 0
        self._cap_start = time.perf_counter()
        self._cap_count = 0
        # JPEG encoding is expensive on the RK3576 CPU (~40 ms per 640x480
        # frame). It runs in a separate thread so the camera+NPU loop stays at
        # 25-30 FPS and the preview is paced independently.
        self._preview_cond = threading.Condition()
        self._preview_frame: Optional[np.ndarray] = None
        self._preview_stop = False
        self._encoder: Optional[threading.Thread] = None

    def open(self) -> None:
        cam = self.camera
        cap = cv2.VideoCapture(int(cam) if str(cam).isdigit() else cam, cv2.CAP_V4L2)
        if not cap.isOpened():
            cap.release()
            raise RuntimeError(f"cannot open USB camera {cam!r} via V4L2 (busy or missing?)")
        cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.height)
        cap.set(cv2.CAP_PROP_FPS, self.fps)
        try:
            # NB: buffersize=1 halves this camera's V4L2 frame rate to 15 FPS
            # (measured); 2 keeps a steady ~30 FPS while still limiting lag.
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 2)
        except Exception:  # noqa: BLE001
            pass
        ok = False
        frame = None
        for _ in range(10):
            ok, frame = cap.read()
            if ok and frame is not None:
                break
            time.sleep(0.05)
        if not ok or frame is None:
            cap.release()
            raise RuntimeError(f"camera {cam!r} opened but returned no frames")
        self.cap = cap
        h, w = frame.shape[:2]
        CAMERA_INFO.update({
            "enabled": True, "opened": True, "running": True, "error": None,
            "device": str(cam), "width": int(w), "height": int(h),
        })
        print(f"[rknn] camera {cam} ready: {w}x{h} @ {self.fps} target fps (MJPG)", flush=True)
        self._encoder = threading.Thread(target=self._encode_loop, daemon=True, name="rknn-preview")
        self._encoder.start()

    def _encode_loop(self) -> None:
        global LATEST_JPEG, JPEG_SEQ
        last_encode = 0.0
        while not self._preview_stop:
            with self._preview_cond:
                self._preview_cond.wait_for(lambda: self._preview_frame is not None or self._preview_stop, timeout=0.5)
                if self._preview_stop:
                    break
                frame = self._preview_frame
                self._preview_frame = None
            if frame is None:
                continue
            now = time.perf_counter()
            if now - last_encode < self.preview_interval:
                continue  # keep only the newest frame; preview pacing is independent
            okj, jpg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, self.jpeg_quality])
            last_encode = time.perf_counter()
            if okj:
                data = jpg.tobytes()
                with FRAME_COND:
                    LATEST_JPEG = data
                    JPEG_SEQ += 1
                    FRAME_COND.notify_all()

    def run(self) -> None:
        global LATEST_JPEG, JPEG_SEQ
        self.running = True
        cap = self.cap
        assert cap is not None
        while self.running:
            ok, frame = cap.read()
            if not ok or frame is None:
                CAMERA_INFO["read_errors"] += 1
                time.sleep(0.01)
                continue
            now = time.perf_counter()
            self._cap_count += 1
            if now - self._cap_start >= 1.0:
                CAMERA_INFO["capture_fps"] = round(self._cap_count / (now - self._cap_start), 1)
                self._cap_start, self._cap_count = now, 0

            t0 = time.perf_counter()
            try:
                with STATE["lock"]:
                    result, stats = self.hand.process(frame)
            except Exception as exc:  # noqa: BLE001
                CAMERA_INFO["error"] = f"inference failed: {exc}"
                STATE["errors"] += 1
                time.sleep(0.02)
                continue
            done = time.perf_counter()
            wall_ms = (done - t0) * 1000.0
            self._fps_count += 1
            if done - self._fps_start >= 1.0:
                CAMERA_INFO["fps"] = round(self._fps_count / (done - self._fps_start), 2)
                self._fps_start, self._fps_count = done, 0

            # Hand the newest frame to the preview encoder thread (non-blocking).
            with self._preview_cond:
                self._preview_frame = frame
                self._preview_cond.notify()

            CAMERA_INFO["frames"] += 1
            with FRAME_COND:
                FRAME.update({
                    "seq": FRAME["seq"] + 1,
                    "ok": True,
                    "hand_present": result is not None,
                    "landmarks": result.landmarks if result is not None else None,
                    "handedness": result.handedness if result is not None else None,
                    "hand_score": round(result.hand_score, 4) if result is not None else 0.0,
                    "palm_score": round(result.palm_score, 4) if result is not None else 0.0,
                    "infer_ms": round(float(stats.get("infer_ms", 0.0)), 2),
                    "palm_ms": round(float(stats.get("palm_ms", 0.0)), 2),
                    "landmark_ms": round(float(stats.get("landmark_ms", 0.0)), 2),
                    "preprocess_ms": round(float(stats.get("preprocess_ms", 0.0)), 2),
                    "wall_ms": round(wall_ms, 2),
                    "tracked": bool(stats.get("tracked", False)),
                    "fps": CAMERA_INFO["fps"],
                    "frame_size": [int(frame.shape[1]), int(frame.shape[0])],
                    "timestamp_ms": int(time.time() * 1000),
                })
        if self.cap is not None:
            self.cap.release()

    def stop(self) -> None:
        self.running = False
        CAMERA_INFO["running"] = False
        with self._preview_cond:
            self._preview_stop = True
            self._preview_cond.notify_all()
        if self._encoder is not None and self._encoder.is_alive():
            self._encoder.join(timeout=1.0)


class Handler(BaseHTTPRequestHandler):
    server_version = "RKNNHandService/2.0"
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True

    def log_message(self, fmt, *args):
        return

    def _send_json(self, code: int, payload: dict) -> None:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Pixel-Format, X-Frame-Width, X-Frame-Height")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _health_payload(self) -> dict:
        cam_ok = (not CAMERA_INFO["enabled"]) or (
            CAMERA_INFO["opened"] and CAMERA_INFO["running"] and not CAMERA_INFO["error"]
        )
        return {
            "ok": STATE["hand"] is not None and cam_ok,
            "backend": "RKNN NPU (RKNPU2 2.5.0, RK3576)",
            "mode": "native-camera" if CAMERA_INFO["enabled"] else "inference-only",
            "inference": "NPU core0 palm + core1 hand_landmark_lite (FP16 RKNN)",
            "palm_model": os.path.basename(DEFAULT_PALM),
            "landmark_model": os.path.basename(DEFAULT_LANDMARK),
            "camera": dict(CAMERA_INFO),
            "fps": CAMERA_INFO["fps"],
            "seq": FRAME["seq"],
            "error": CAMERA_INFO["error"],
            "uptime_s": round(time.time() - STATE["started_at"], 1),
            "requests": STATE["requests"],
            "errors": STATE["errors"],
        }

    def do_GET(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path in ("/health", "/"):
            self._send_json(200, self._health_payload())
            return
        if path == "/stats":
            payload = self._health_payload()
            payload.update({"frames": CAMERA_INFO["frames"], "last_infer_ms": round(float(FRAME["infer_ms"]), 2)})
            self._send_json(200, payload)
            return
        if path == "/state":
            with FRAME_COND:
                snap = dict(FRAME)
            snap["ok"] = True
            snap["camera_fps"] = CAMERA_INFO["fps"]
            snap["camera"] = {"opened": CAMERA_INFO["opened"], "error": CAMERA_INFO["error"]}
            self._send_json(200, snap)
            return
        if path in ("/stream.mjpg", "/snapshot.jpg"):
            self._serve_camera(path)
            return
        self._send_json(404, {"ok": False, "error": "not found"})

    def _serve_camera(self, path: str) -> None:
        if not CAMERA_INFO["enabled"]:
            self._send_json(503, {"ok": False, "error": "camera mode disabled (--no-camera)"})
            return
        if path == "/snapshot.jpg":
            with FRAME_COND:
                FRAME_COND.wait_for(lambda: LATEST_JPEG is not None, timeout=2.0)
                data = LATEST_JPEG
            if data is None:
                self._send_json(503, {"ok": False, "error": "no camera frame yet"})
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        # MJPEG multipart stream; one request keeps one HTTP/1.1 connection open.
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Connection", "close")
        self.end_headers()
        last_seq = 0
        try:
            while CAMERA_INFO["running"] and not CAMERA_INFO["error"]:
                with FRAME_COND:
                    FRAME_COND.wait_for(lambda: JPEG_SEQ != last_seq, timeout=2.0)
                    if JPEG_SEQ == last_seq or LATEST_JPEG is None:
                        continue
                    last_seq = JPEG_SEQ
                    data = LATEST_JPEG
                self.wfile.write(
                    b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                    + str(len(data)).encode("ascii") + b"\r\n\r\n" + data + b"\r\n"
                )
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            return

    def do_POST(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path not in ("/infer", "/"):
            self._send_json(404, {"ok": False, "error": "not found"})
            return
        hand = STATE["hand"]
        if hand is None:
            self._send_json(503, {"ok": False, "error": "RKNN models are not loaded yet"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(400, {"ok": False, "error": "invalid frame body size"})
            return
        body = self.rfile.read(length)
        frame = None
        if self.headers.get("X-Pixel-Format", "").lower() == "rgba":
            try:
                rw = int(self.headers.get("X-Frame-Width", "0"))
                rh = int(self.headers.get("X-Frame-Height", "0"))
                if rw > 0 and rh > 0 and rw * rh * 4 == len(body):
                    rgba = np.frombuffer(body, dtype=np.uint8).reshape(rh, rw, 4)
                    frame = cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGR)
            except Exception:  # noqa: BLE001
                frame = None
        if frame is None:
            frame = cv2.imdecode(np.frombuffer(body, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            STATE["errors"] += 1
            self._send_json(400, {"ok": False, "error": "could not decode frame"})
            return
        t0 = time.perf_counter()
        try:
            with STATE["lock"]:
                result, stats = hand.process(frame)
            wall_ms = (time.perf_counter() - t0) * 1000.0
        except Exception as exc:  # noqa: BLE001
            STATE["errors"] += 1
            self._send_json(500, {"ok": False, "error": f"RKNN inference failed: {exc}"})
            return
        STATE["requests"] += 1
        STATE["last_infer_ms"] = float(stats.get("infer_ms", 0.0))
        payload = {
            "ok": True,
            "hand_present": result is not None,
            "landmarks": result.landmarks if result is not None else None,
            "handedness": result.handedness if result is not None else None,
            "infer_ms": round(float(stats.get("infer_ms", 0.0)), 2),
            "wall_ms": round(wall_ms, 2),
        }
        if result is not None:
            payload.update({"hand_score": round(result.hand_score, 4), "palm_score": round(result.palm_score, 4)})
        self._send_json(200, payload)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=int(os.environ.get("RKNN_PORT", "8765")))
    ap.add_argument("--palm", default=DEFAULT_PALM)
    ap.add_argument("--landmark", default=DEFAULT_LANDMARK)
    ap.add_argument("--camera", default=os.environ.get("RKNN_CAMERA", "0"))
    ap.add_argument("--no-camera", action="store_true", help="serve /infer only (debug)")
    ap.add_argument("--width", type=int, default=640)
    ap.add_argument("--height", type=int, default=480)
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--preview-fps", type=float, default=12.0)
    ap.add_argument("--jpeg-quality", type=int, default=72)
    args = ap.parse_args()

    for p in (args.palm, args.landmark):
        if not os.path.isfile(p):
            print(f"[rknn] missing model: {p}", file=sys.stderr)
            return 1
    print(f"[rknn] loading palm={os.path.basename(args.palm)} landmark={os.path.basename(args.landmark)}", flush=True)
    t0 = time.perf_counter()
    hand = HandRKNN(args.palm, args.landmark)
    try:
        hand.process(np.zeros((360, 480, 3), dtype=np.uint8))  # warm up both NPU cores
    except Exception as exc:  # noqa: BLE001
        print(f"[rknn] warmup warning: {exc}", file=sys.stderr, flush=True)
    STATE["hand"] = hand

    worker: Optional[CameraWorker] = None
    if not args.no_camera:
        worker = CameraWorker(hand, args.camera, args.width, args.height, args.fps, args.preview_fps, args.jpeg_quality)
        try:
            worker.open()
        except Exception as exc:  # noqa: BLE001
            print(f"[rknn] camera init failed: {exc}", file=sys.stderr, flush=True)
            hand.close()
            return 2
        worker.start()

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    mode = f"camera={args.camera} {CAMERA_INFO['width']}x{CAMERA_INFO['height']}" if worker else "inference-only"
    print(f"[rknn] ready in {(time.perf_counter() - t0) * 1000:.0f} ms ({mode}) -> http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if worker is not None:
            worker.stop()
            worker.join(timeout=2.0)
        server.server_close()
        hand.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
