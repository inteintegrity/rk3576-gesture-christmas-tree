# RKNN NPU hand tracking (RK3576 / RKNPU2)

Default path for `./start.sh`. The native Python service owns the USB camera and runs both
MediaPipe hand models on the RK3576 NPU.

## Runtime flow

```text
USB camera --V4L2--> rknn/hand_service.py (127.0.0.1:8765)
                        |  palm_detection_full.rknn   -> NPU core 0
                        |  hand_landmark_lite.rknn   -> NPU core 1
                        |  ROI tracking fallback + 21 landmarks
                        |
                        +--> GET /state        tiny JSON polled by the page (landmarks)
                        +--> GET /stream.mjpg  MJPEG preview shown by <img>
                        +--> GET /health       startup check + live NPU/camera stats

scripts/serve.mjs (127.0.0.1:4173) proxies /rknn/* --> 127.0.0.1:8765
Chromium renders the Three.js scene + skeleton overlay; it does NOT call getUserMedia.
```

Only camera capture, HTTP handling and numpy/OpenCV pre/post-processing run on the CPU. The two neural
network inferences (`rknnlite.api.RKNNLite`) run on the NPU (RKNPU2 runtime 2.5.0, driver 0.9.8).

## Files

| File | Purpose |
| --- | --- |
| `hand_service.py` | V4L2 camera thread + inference loop + preview encoder thread + HTTP endpoints (`/health`, `/state`, `/stream.mjpg`, `/snapshot.jpg`, `/infer`) |
| `hand_pipeline.py` | Pre/post-processing and two RKNNLite contexts (palm core0, landmark core1), ROI tracking fallback |
| `models/palm_detection_full.rknn` | FP16 RKNN palm detector, input `1x192x192x3` uint8 RGB NHWC |
| `models/hand_landmark_lite.rknn` | FP16 RKNN 21-point landmark model, input `1x224x224x3` uint8 RGB NHWC |
| `models_src/` | ONNX sources + original MediaPipe TFLite models |
| `convert_models.py` | ONNX → RKNN conversion (Toolkit2 2.5.0 aarch64, target `rk3576`, FP16, mean 0 / std 255) |
| `lib/librknnrt.so` | RKNPU2 runtime 2.5.0 (aarch64), copied from the existing `rk3576-yolo-pose` runtime |
| `run-service.sh` | Finds a Python runtime with `rknn-toolkit-lite2`, OpenCV, NumPy (project `rknn/runtime/venv` or `../rk3576-yolo-pose/runtime/venv`) and starts the service |
| `toolkit-venv/` | Conversion-only environment (torch, onnx, scipy, rknn-toolkit2 2.5.0); not needed at runtime |

## Model conversion (reproducible)

RKNN Toolkit2 on aarch64 does not support `load_tflite`, so ONNX sources are used (from
`PINTO0309/hand-gesture-recognition-using-onnx`, Apache-2.0, itself converted from MediaPipe Hands):

* `models_src/palm_detection_pruned.onnx`: `palm_detection_full_inf_post_192x192.onnx` with the graph cut
  before `NonMaxSuppression`; outputs `scores [2016]`, `boxes_xyxy [2016,4]`, `box_x/y/size [2016,3]`,
  `kp0 [2016,2]`, `kp2 [2016,2]`. NMS + ROI decoding are done in NumPy in `hand_pipeline.py`.
* `models_src/hand_landmark_b1.onnx`: `hand_landmark_sparse_Nx3x224x224.onnx` with batch dimension fixed to 1.

```bash
# Conversion environment used on this board (already installed under rknn/toolkit-venv):
#   Python 3.12 (from ../rk3576-yolo-pose/runtime/python)
#   pip install rknn_toolkit2-2.5.0-cp312-cp312-manylinux_2_17_aarch64.manylinux2014_aarch64.whl
#   pip install numpy==1.26.4 protobuf==4.25.4 onnx==1.18.0 torch==2.2.0 scipy onnxruntime opencv-python-headless
rknn/toolkit-venv/bin/python rknn/convert_models.py
```

The resulting models are already checked in under `rknn/models/`.

## Pipeline details / accuracy work

* Palm detection: 192×192 letterbox (aspect-preserving, zero padded), SSD anchor decode (2016 anchors,
  strides 8/16/16/16, fixed anchor size), sigmoid score threshold **0.50** (MediaPipe default; 0.60 missed
  hands), greedy IoU NMS 0.30.
* ROI: `side = 2.9 × box_size`, center shifted half a box toward the fingers, rotation from wrist (kp0) to
  middle-finger MCP (kp2). ROI is affine-warped upright to 224×224 for the landmark model.
* Landmark model: 21 landmarks (x,y,z in crop pixels) + hand presence + handedness; `hand_score >= 0.50`.
  Landmarks are projected back through the inverse affine to normalized original-frame coordinates.
* Tracking: if palm detection misses a frame, the last good ROI is reused for up to 0.45 s while the landmark
  model keeps tracking; 5 consecutive misses reset the ROI.
* Camera: OpenCV V4L2, MJPG, 640×480@30. Note `cv2.CAP_PROP_BUFFERSIZE=1` halves this camera's rate to 15 FPS;
  buffer size 2 keeps ~30 FPS. Preview JPEG encoding runs in a separate thread (12 fps) so it never blocks
  the NPU inference loop.

## Validation

* 12 rotated images (open palm + fist, angles 0/±30/±60/90°): 12/12 detected by RKNN; gesture classification
  identical to MediaPipe JS; average landmark position error 0.6%–1.3% of frame size.
* Real USB camera: live `OPEN HAND ↔ FIST ↔ NO HAND` transitions with 21 landmarks drawn in the preview;
  see `benchmarks/rknn-native-real-camera.log`.
* 5-minute soak: see `benchmarks/rknn-soak-5min.summary.json` and `benchmarks/rknn-service-soak.log`.

## Useful commands

```bash
# service only (camera + NPU), foreground
rknn/run-service.sh
# health / latest state / snapshot
curl -s http://127.0.0.1:8765/health
curl -s http://127.0.0.1:8765/state
curl -s -o /tmp/snapshot.jpg http://127.0.0.1:8765/snapshot.jpg
# HTTP fallback: single-frame inference without owning the camera
rknn/run-service.sh --no-camera
curl -s -X POST -H 'Content-Type: image/jpeg' --data-binary @hand.jpg http://127.0.0.1:8765/infer
```
