#!/usr/bin/env python3
"""RKNN NPU hand detection + 21-point landmark pipeline (RK3576 / RKNPU2).

Models (FP16 RKNN, converted from MediaPipe Hands via ONNX):
  * palm_detection_full.rknn  : input 1x192x192x3 uint8 RGB -> pre-NMS raw scores/boxes/keypoints
  * hand_landmark_lite.rknn   : input 1x224x224x3 uint8 RGB -> 63 landmark values + hand score + handedness

Pre/post-processing follows the MediaPipe Hands / PINTO0309 ONNX pipeline:
  - letterbox resize & pad to 192x192, anchored IoU NMS + weighted palm ROI
  - rotate/crop the palm ROI, run the landmark model, project the 21 landmarks
    back into original frame coordinates.

The browser sends 480x360 RGB JPEG frames; landmarks are returned in normalized
[0,1] frame coordinates compatible with utils/gestureClassifier.ts.
"""
from __future__ import annotations

import json
import math
import os
import sys
import time
from dataclasses import dataclass
from typing import List, Optional, Sequence, Tuple

import cv2
import numpy as np

PALM_INPUT = 192
LANDMARK_INPUT = 224
# MediaPipe Hands default min_detection_confidence is 0.5; 0.6 (the ONNX
# reference default) missed hands under dim light / motion.
PALM_SCORE_THRESHOLD = 0.50
PALM_NMS_IOU = 0.30
PALM_ROI_SCALE = 2.9  # MediaPipe RectTransformation scale (2.6 official, 2.9 in the ONNX reference pipeline)
LANDMARK_HAND_SCORE_THRESHOLD = 0.50
ROI_TRACK_GRACE_S = 0.45  # reuse last good ROI if palm detection briefly misses


@dataclass
class HandResult:
    landmarks: List[dict]  # 21 x {x, y, z} normalized to the original frame
    handedness: str
    hand_score: float
    palm_score: float
    roi: Tuple[float, float, float, float]  # cx, cy, side_px, angle_deg (debug/visualization)


def normalize_radians(angle: float) -> float:
    return (angle + math.pi) % (2.0 * math.pi) - math.pi


def _softmax(x: np.ndarray) -> np.ndarray:
    e = np.exp(x - np.max(x))
    return e / np.sum(e)


class PalmDetector:
    """RKNN palm detector with numpy NMS + MediaPipe SSD post-processing."""

    def __init__(self, model_path: str, core_mask: int):
        from rknnlite.api import RKNNLite

        self.model_path = model_path
        self.rknn = RKNNLite()
        ret = self.rknn.load_rknn(model_path)
        if ret != 0:
            raise RuntimeError(f"RKNNLite.load_rknn failed for palm model ({ret})")
        ret = self.rknn.init_runtime(core_mask=core_mask)
        if ret != 0:
            raise RuntimeError(f"RKNNLite.init_runtime failed for palm model ({ret})")
        self.core_mask = core_mask

    def preprocess(self, frame_bgr: np.ndarray) -> Tuple[np.ndarray, float, int, int]:
        h, w = frame_bgr.shape[:2]
        scale = min(PALM_INPUT / w, PALM_INPUT / h)
        rw = max(1, int(w * scale))
        rh = max(1, int(h * scale))
        resized = cv2.resize(frame_bgr, (rw, rh), interpolation=cv2.INTER_LINEAR)
        canvas = np.zeros((PALM_INPUT, PALM_INPUT, 3), dtype=np.uint8)
        pad_x = int(PALM_INPUT / 2 - rw / 2)
        pad_y = int(PALM_INPUT / 2 - rh / 2)
        canvas[pad_y : pad_y + rh, pad_x : pad_x + rw] = resized
        rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)
        return rgb, scale, pad_x, pad_y

    def __call__(self, frame_bgr: np.ndarray) -> Tuple[Optional[Tuple[float, float, float, float, float]], float, float]:
        """Returns ((cx, cy, side_px, angle_deg, palm_score), infer_ms, preprocess_ms)."""
        t_pre = time.perf_counter()
        rgb, _scale, _pad_x, _pad_y = self.preprocess(frame_bgr)
        inp = rgb[None, ...]  # NHWC uint8, RKNN normalizes mean=0 std=255
        t_inf = time.perf_counter()
        outs = self.rknn.inference(inputs=[inp], data_format="nhwc", data_type="uint8")
        infer_ms = (time.perf_counter() - t_inf) * 1000.0
        pre_ms = (t_inf - t_pre) * 1000.0
        if outs is None or len(outs) < 5:
            raise RuntimeError("Palm RKNN inference returned no outputs")

        scores = np.asarray(outs[0]).reshape(-1)
        xyxy = np.asarray(outs[1]).reshape(-1, 4)
        box_xysize = np.asarray(outs[2]).reshape(-1, 3)
        kp0 = np.asarray(outs[3]).reshape(-1, 2)
        kp2 = np.asarray(outs[4]).reshape(-1, 2)

        keep = scores > PALM_SCORE_THRESHOLD
        if not np.any(keep):
            return None, infer_ms, pre_ms

        # Greedy IoU NMS on score-sorted candidates; keep the best palm.
        cand = np.nonzero(keep)[0]
        cand = cand[np.argsort(-scores[cand])]
        chosen: List[int] = []
        while cand.size > 0 and len(chosen) < 4:
            gi = int(cand[0])
            chosen.append(gi)
            if cand.size == 1:
                break
            b = xyxy[gi]
            rest = cand[1:]
            rb = xyxy[rest]
            xx1 = np.maximum(b[0], rb[:, 0])
            yy1 = np.maximum(b[1], rb[:, 1])
            xx2 = np.minimum(b[2], rb[:, 2])
            yy2 = np.minimum(b[3], rb[:, 3])
            inter = np.maximum(0.0, xx2 - xx1) * np.maximum(0.0, yy2 - yy1)
            area_b = max(0.0, (b[2] - b[0]) * (b[3] - b[1]))
            area_r = np.maximum(0.0, (rb[:, 2] - rb[:, 0]) * (rb[:, 3] - rb[:, 1]))
            iou = inter / np.maximum(1e-6, area_b + area_r - inter)
            cand = rest[iou <= PALM_NMS_IOU]

        gi = chosen[0]
        score = float(scores[gi])
        bx, by, box_size = (float(v) for v in box_xysize[gi])
        k0x, k0y = (float(v) for v in kp0[gi])
        k2x, k2y = (float(v) for v in kp2[gi])

        h, w = frame_bgr.shape[:2]
        square_side = float(max(h, w))
        pad_x = (square_side - w) * 0.5
        pad_y = (square_side - h) * 0.5

        kp02_x = k2x - k0x
        kp02_y = k2y - k0y
        rotation = normalize_radians(0.5 * math.pi - math.atan2(-kp02_y, kp02_x))
        # PINTO palm postprocess (coordinates normalized to the square canvas).
        cx = bx * square_side + 0.5 * box_size * square_side * math.sin(rotation) - pad_x
        cy = by * square_side - 0.5 * box_size * square_side * math.cos(rotation) - pad_y
        side_px = PALM_ROI_SCALE * box_size * square_side
        return (cx, cy, side_px, math.degrees(rotation), score), infer_ms, pre_ms

    def close(self) -> None:
        try:
            self.rknn.release()
        except Exception:
            pass


class HandLandmarkEstimator:
    """RKNN 21-point hand landmark model (224x224 RGB uint8 NHWC)."""

    def __init__(self, model_path: str, core_mask: int):
        from rknnlite.api import RKNNLite

        self.model_path = model_path
        self.rknn = RKNNLite()
        ret = self.rknn.load_rknn(model_path)
        if ret != 0:
            raise RuntimeError(f"RKNNLite.load_rknn failed for landmark model ({ret})")
        ret = self.rknn.init_runtime(core_mask=core_mask)
        if ret != 0:
            raise RuntimeError(f"RKNNLite.init_runtime failed for landmark model ({ret})")
        self.core_mask = core_mask

    def __call__(self, frame_bgr: np.ndarray, roi: Tuple[float, float, float, float]):
        cx, cy, side_px, angle_deg = roi
        h, w = frame_bgr.shape[:2]
        side_px = max(8.0, side_px)
        scale = LANDMARK_INPUT / side_px
        # Forward affine: original frame -> upright 224x224 ROI crop.
        m = cv2.getRotationMatrix2D((cx, cy), angle_deg, scale)
        m[0, 2] += LANDMARK_INPUT / 2.0 - cx
        m[1, 2] += LANDMARK_INPUT / 2.0 - cy
        crop_bgr = cv2.warpAffine(
            frame_bgr,
            m,
            (LANDMARK_INPUT, LANDMARK_INPUT),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=(0, 0, 0),
        )
        crop_rgb = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2RGB)
        t_inf = time.perf_counter()
        outs = self.rknn.inference(inputs=[crop_rgb[None, ...]], data_format="nhwc", data_type="uint8")
        infer_ms = (time.perf_counter() - t_inf) * 1000.0
        if outs is None or len(outs) < 3:
            raise RuntimeError("Landmark RKNN inference returned no outputs")
        xyz = np.asarray(outs[0]).reshape(21, 3).astype(np.float32)
        hand_score = float(np.asarray(outs[1]).reshape(-1)[0])
        handed_raw = float(np.asarray(outs[2]).reshape(-1)[0])

        # Inverse affine: crop pixels -> original frame pixels.
        inv = cv2.invertAffineTransform(m)
        px = xyz[:, 0]
        py = xyz[:, 1]
        src_x = inv[0, 0] * px + inv[0, 1] * py + inv[0, 2]
        src_y = inv[1, 0] * px + inv[1, 1] * py + inv[1, 2]
        # z is expressed in crop-width units; convert to a frame-width scale.
        z_scale = (side_px / LANDMARK_INPUT) / float(w)
        landmarks = [
            {"x": float(src_x[i] / w), "y": float(src_y[i] / h), "z": float(xyz[i, 2] * z_scale)}
            for i in range(21)
        ]
        # MediaPipe handedness.txt maps 0 -> Left, 1 -> Right (mirrored input flips it).
        handedness = "Right" if handed_raw > 0.5 else "Left"
        return landmarks, hand_score, handedness, infer_ms, crop_bgr

    def close(self) -> None:
        try:
            self.rknn.release()
        except Exception:
            pass


class HandRKNN:
    def __init__(self, palm_model: str, landmark_model: str):
        from rknnlite.api import RKNNLite

        # RK3576 exposes two NPU cores; palm detection and landmarks each get one.
        self.palm = PalmDetector(palm_model, RKNNLite.NPU_CORE_0)
        self.landmark = HandLandmarkEstimator(landmark_model, RKNNLite.NPU_CORE_1)
        # Lightweight per-frame tracking state (like MediaPipe's hand tracker):
        # if palm detection misses for a frame, reuse the previous good ROI and
        # let the landmark model keep the skeleton alive.
        self._last_roi: Optional[Tuple[float, float, float, float]] = None
        self._last_good_ts = 0.0
        self._miss_count = 0

    def process(self, frame_bgr: np.ndarray):
        t0 = time.perf_counter()
        palm_res, palm_ms, pre_ms = self.palm(frame_bgr)
        roi: Optional[Tuple[float, float, float, float]] = None
        palm_score = 0.0
        tracked = False
        if palm_res is not None:
            cx, cy, side_px, angle, palm_score = palm_res
            roi = (cx, cy, side_px, angle)
        elif self._last_roi is not None and (t0 - self._last_good_ts) <= ROI_TRACK_GRACE_S:
            roi = self._last_roi
            tracked = True

        if roi is None:
            self._miss_count += 1
            if self._miss_count >= 5:
                self._last_roi = None
            return None, {
                "infer_ms": palm_ms,
                "preprocess_ms": pre_ms,
                "palm_ms": palm_ms,
                "landmark_ms": 0.0,
                "palm_score": 0.0,
                "tracked": False,
            }

        cx, cy, side_px, angle = roi
        landmarks, hand_score, handedness, lm_ms, _crop = self.landmark(frame_bgr, roi)
        if hand_score < LANDMARK_HAND_SCORE_THRESHOLD:
            self._miss_count += 1
            if self._miss_count >= 5:
                self._last_roi = None
            return None, {
                "infer_ms": palm_ms + lm_ms,
                "preprocess_ms": pre_ms,
                "palm_ms": palm_ms,
                "landmark_ms": lm_ms,
                "hand_score": hand_score,
                "tracked": tracked,
            }

        # Success: remember this ROI for short tracking fallback.
        self._last_roi = roi
        self._last_good_ts = time.perf_counter()
        self._miss_count = 0
        result = HandResult(
            landmarks=landmarks,
            handedness=handedness,
            hand_score=hand_score,
            palm_score=palm_score,
            roi=roi,
        )
        stats = {
            "infer_ms": palm_ms + lm_ms,
            "preprocess_ms": pre_ms,
            "palm_ms": palm_ms,
            "landmark_ms": lm_ms,
            "hand_score": hand_score,
            "palm_score": palm_score,
            "tracked": tracked,
        }
        return result, stats

    def close(self):
        self.palm.close()
        self.landmark.close()


def _main() -> int:
    import argparse

    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser(description="Test RKNN hand pipeline on an image and print landmarks JSON")
    ap.add_argument("--image", required=True)
    ap.add_argument("--palm", default=os.path.join(here, "models", "palm_detection_full.rknn"))
    ap.add_argument("--landmark", default=os.path.join(here, "models", "hand_landmark_lite.rknn"))
    ap.add_argument("--out", default=None, help="optional debug image path")
    args = ap.parse_args()

    frame = cv2.imread(args.image)
    if frame is None:
        raise SystemExit(f"cannot read image: {args.image}")
    hand = HandRKNN(args.palm, args.landmark)
    try:
        # warm up
        result, stats = hand.process(frame)
        t0 = time.perf_counter()
        for _ in range(10):
            result, stats = hand.process(frame)
        avg = (time.perf_counter() - t0) * 100.0
        if result is None:
            print(json.dumps({"found": False, "stats": stats, "avg_process_ms": avg}))
            return 0
        if args.out:
            dbg = frame.copy()
            cx, cy, side, angle = result.roi
            box = cv2.boxPoints(((cx, cy), (side, side), angle)).astype(np.int32)
            cv2.drawContours(dbg, [box], 0, (0, 255, 0), 2)
            for i, p in enumerate(result.landmarks):
                cv2.circle(dbg, (int(p["x"] * frame.shape[1]), int(p["y"] * frame.shape[0])), 5, (0, 0, 255), -1)
                cv2.putText(dbg, str(i), (int(p["x"] * frame.shape[1]) + 4, int(p["y"] * frame.shape[0]) - 4),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.4, (255, 255, 0), 1, cv2.LINE_AA)
            cv2.imwrite(args.out, dbg)
        print(json.dumps({
            "found": True,
            "handedness": result.handedness,
            "hand_score": result.hand_score,
            "palm_score": result.palm_score,
            "stats": stats,
            "avg_process_ms": avg,
            "landmarks": result.landmarks,
        }))
    finally:
        hand.close()
    return 0


if __name__ == "__main__":
    sys.exit(_main())
