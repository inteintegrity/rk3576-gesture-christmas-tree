#!/usr/bin/env python3
"""Convert the MediaPipe Hands ONNX models to FP16 RKNN for RK3576 (RKNPU2).

RKNN Toolkit2 on aarch64 does not implement load_tflite, so ONNX sources are used:
  * rknn/models_src/palm_detection_pruned.onnx
      derived from PINTO0309/hand-gesture-recognition-using-onnx
      palm_detection_full_inf_post_192x192.onnx (Apache-2.0) by cutting the graph
      before NonMaxSuppression and exposing: scores, boxes_xyxy, box_x/y/size,
      kp0, kp2 (NMS + ROI decoding are done in numpy in hand_pipeline.py).
  * rknn/models_src/hand_landmark_b1.onnx
      hand_landmark_sparse_Nx3x224x224.onnx from the same repository with the
      batch dimension fixed to 1 (input 1x3x224x224).

Runtime input: uint8 RGB NHWC [1,192,192,3] / [1,224,224,3].
mean_values=[[0,0,0]], std_values=[[255,255,255]] bakes 0..1 normalization into
the RKNN preprocessing so the NPU receives normalized tensors while the Python
runtime passes plain uint8 frames. Quantization is disabled (FP16) to match the
float ONNX/TFLite accuracy.

Usage:
    rknn/toolkit-venv/bin/python rknn/convert_models.py
"""
from __future__ import annotations

import argparse
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def convert_one(onnx_path: str, out_path: str, target: str, verbose: bool) -> None:
    from rknn.api import RKNN

    if not os.path.isfile(onnx_path):
        raise FileNotFoundError(onnx_path)
    print(f"[convert] {os.path.basename(onnx_path)} -> {os.path.basename(out_path)} (target={target}, FP16)")
    rknn = RKNN(verbose=verbose)
    try:
        ret = rknn.config(
            mean_values=[[0, 0, 0]],
            std_values=[[255, 255, 255]],
            target_platform=target,
        )
        if ret != 0:
            raise RuntimeError(f"rknn.config failed: {ret}")
        ret = rknn.load_onnx(model=onnx_path)
        if ret != 0:
            raise RuntimeError(f"load_onnx failed: {ret}")
        ret = rknn.build(do_quantization=False)
        if ret != 0:
            raise RuntimeError(f"rknn.build failed: {ret}")
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        ret = rknn.export_rknn(out_path)
        if ret != 0:
            raise RuntimeError(f"export_rknn failed: {ret}")
        print(f"[convert] wrote {out_path} ({os.path.getsize(out_path)} bytes)")
    finally:
        rknn.release()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--palm", default=os.path.join(HERE, "models_src", "palm_detection_pruned.onnx"))
    ap.add_argument("--landmark", default=os.path.join(HERE, "models_src", "hand_landmark_b1.onnx"))
    ap.add_argument("--out-dir", default=os.path.join(HERE, "models"))
    ap.add_argument("--target", default="rk3576")
    ap.add_argument("--only", choices=["palm", "landmark"], default=None)
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    if args.only in (None, "palm"):
        convert_one(args.palm, os.path.join(args.out_dir, "palm_detection_full.rknn"), args.target, args.verbose)
    if args.only in (None, "landmark"):
        convert_one(args.landmark, os.path.join(args.out_dir, "hand_landmark_lite.rknn"), args.target, args.verbose)
    return 0


if __name__ == "__main__":
    sys.exit(main())
