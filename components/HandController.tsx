import React, { useEffect, useRef, useState } from 'react';
import mpDrawing from '@mediapipe/drawing_utils';
import { EMPTY_HAND_STATS, GestureType, HandControllerProps, HandStats } from '../types';
import { createHandTracker, HandTracker } from '../vision/createHandTracker';
import { GestureStabilizer, LandmarkPoint } from '../utils/gestureClassifier';

// MediaPipe hand topology (21 landmarks, 21 bones). Kept local so the drawing
// utilities cannot break if a CDN/ESM export shape changes.
const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const STATS_EMIT_INTERVAL_MS = 500;

const drawUtils = mpDrawing as any;
const drawConnectorsFn = drawUtils.drawConnectors ?? drawUtils.default?.drawConnectors;
const drawLandmarksFn = drawUtils.drawLandmarks ?? drawUtils.default?.drawLandmarks;
const HAND_CONNECTIONS_RESOLVED: Array<[number, number]> = drawUtils.HAND_CONNECTIONS ?? HAND_CONNECTIONS;

// Transparent overlay canvas: draws only the 21-point skeleton. The live camera
// is either the <video> element (MediaPipe mode) or the native MJPEG <img>
// (RKNN mode) underneath; neither is copied through this canvas.
function drawSkeleton(canvasElement: HTMLCanvasElement, landmarks: LandmarkPoint[] | null | undefined): void {
  const ctx = canvasElement.getContext('2d');
  if (!ctx) return;
  const width = canvasElement.width;
  const height = canvasElement.height;
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  if (landmarks && landmarks.length === 21) {
    if (drawConnectorsFn) {
      drawConnectorsFn(ctx, landmarks, HAND_CONNECTIONS_RESOLVED, { color: '#35F2A6', lineWidth: 2 });
    } else {
      ctx.strokeStyle = '#35F2A6';
      ctx.lineWidth = 2;
      for (const [a, b] of HAND_CONNECTIONS_RESOLVED) {
        ctx.beginPath();
        ctx.moveTo(landmarks[a].x * width, landmarks[a].y * height);
        ctx.lineTo(landmarks[b].x * width, landmarks[b].y * height);
        ctx.stroke();
      }
    }
    if (drawLandmarksFn) {
      drawLandmarksFn(ctx, landmarks, { color: '#FF4D4D', lineWidth: 1, radius: 3 });
    } else {
      ctx.fillStyle = '#FF4D4D';
      for (const p of landmarks) {
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

const NATIVE_STATE_POLL_MS = 25;

function cameraErrorMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Camera permission denied. Allow camera access and reload.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No USB camera found. Check the camera connection.';
  if (name === 'NotReadableError') return 'Camera is busy or unreadable. Close other apps using it.';
  const message = err instanceof Error ? err.message : String(err);
  return `Camera / hand tracker failed: ${message}`;
}

const HandController: React.FC<HandControllerProps> = ({ onGestureChange, onStats, active, config, hidePreview }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewImgRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Keep latest callbacks/flags in refs. Gesture state updates from App re-render
  // this component, but must NEVER re-run the camera-initialization effect.
  const callbacksRef = useRef({ onGestureChange, onStats });
  callbacksRef.current.onGestureChange = onGestureChange;
  callbacksRef.current.onStats = onStats;
  const hidePreviewRef = useRef(Boolean(hidePreview));
  hidePreviewRef.current = Boolean(hidePreview);

  const { tracker: trackerKind, cameraWidth, cameraHeight } = config;
  // Detection rate can change with quality presets without touching the camera.
  const handFpsRef = useRef(config.handFps);
  handFpsRef.current = config.handFps;

  useEffect(() => {
    // RKNN uses the native camera service (separate effect below).
    if (!active || trackerKind === 'rknn') return;
    const videoElement = videoRef.current;
    const canvasElement = canvasRef.current;
    if (!videoElement || !canvasElement) return;

    let stopped = false;
    let rafId: number | null = null;
    let stream: MediaStream | null = null;
    let tracker: HandTracker | null = null;

    const stabilizer = new GestureStabilizer({ confirmFrames: 3, minHoldMs: 350, lostFrames: 5 });

    // Detection-rate / inference-time measurement (real completed detections).
    let sendStartedAt = 0;
    let lastCompletedAt = 0;
    let emaIntervalMs = 0;
    let emaInferenceMs = 0;
    let completedSamples = 0;

    const stats: HandStats = { ...EMPTY_HAND_STATS, confirmTarget: stabilizer.confirmTarget };
    let lastStatsEmit = 0;

    const emitStats = (force = false) => {
      const now = performance.now();
      if (!force && now - lastStatsEmit < STATS_EMIT_INTERVAL_MS) return;
      lastStatsEmit = now;
      if (stopped) return;
      callbacksRef.current.onStats?.({ ...stats });
    };

    const onFrame = (frame: { landmarks: LandmarkPoint[] | null; image?: CanvasImageSource | null }) => {
      if (stopped) return;
      const completedAt = performance.now();
      const inferenceMs = sendStartedAt > 0 ? completedAt - sendStartedAt : 0;

      // Drawing FPS: measured from start-to-start spacing of completed detections.
      if (lastCompletedAt > 0) {
        const interval = completedAt - lastCompletedAt;
        emaIntervalMs = emaIntervalMs === 0 ? interval : emaIntervalMs * 0.8 + interval * 0.2;
        completedSamples++;
      }
      lastCompletedAt = completedAt;
      emaInferenceMs = emaInferenceMs === 0 ? inferenceMs : emaInferenceMs * 0.8 + inferenceMs * 0.2;

      const result = stabilizer.update(frame.landmarks?.length ? frame.landmarks : null, completedAt);
      if (result.justChanged && result.stableGesture && result.stableGesture !== GestureType.NONE) {
        callbacksRef.current.onGestureChange(result.stableGesture);
      }

      // Hidden HUD (clean recording mode) skips the 2D preview draw entirely.
      if (!hidePreviewRef.current) {
        drawSkeleton(canvasElement, frame.landmarks);
      }

      stats.handPresent = result.handPresent;
      stats.confidence = result.confidence;
      stats.extendedFingers = result.extendedFingers;
      stats.palmSize = result.palmSize;
      stats.rawGesture = result.rawGesture;
      stats.confirmProgress = result.confirmProgress;
      stats.confirmTarget = result.confirmTarget;
      stats.inferenceMs = emaInferenceMs;
      stats.detectionFps = completedSamples >= 2 && emaIntervalMs > 0 ? 1000 / emaIntervalMs : 0;
      stats.status = 'running';
      stats.error = undefined;
      emitStats(result.justChanged);
    };

    const start = async () => {
      stats.status = 'starting';
      emitStats(true);
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('navigator.mediaDevices.getUserMedia is unavailable (requires localhost or HTTPS).');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            width: { ideal: cameraWidth },
            height: { ideal: cameraHeight },
            frameRate: { ideal: 30, max: 30 },
            facingMode: 'user',
          },
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          stream = null;
          return;
        }

        videoElement.srcObject = stream;
        videoElement.muted = true;
        videoElement.playsInline = true;
        await videoElement.play();
        if (stopped) return;

        // Preview canvas is 320 px wide (cheaper 2D draw at high hand FPS) and
        // keeps the negotiated camera aspect ratio. MediaPipe still receives
        // the full video; the RKNN backend downsamples its own upload frame.
        const vw = videoElement.videoWidth || cameraWidth;
        const vh = videoElement.videoHeight || cameraHeight;
        const previewWidth = 320;
        canvasElement.width = previewWidth;
        canvasElement.height = Math.max(180, Math.round((previewWidth * vh) / Math.max(1, vw)));

        tracker = createHandTracker(trackerKind, {
          assetBaseUrl: import.meta.env.BASE_URL,
          maxNumHands: 1,
          modelComplexity: 0,
          minDetectionConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        await tracker.initialize(onFrame);
        if (stopped) {
          await tracker.close();
          tracker = null;
          return;
        }

        setCameraError(null);
        stats.status = 'running';
        emitStats(true);

        let lastSendAt = 0;

        // rAF-synchronised throttled loop (same rhythm as the original demo).
        // Yielding back to the browser's frame loop between detections gives the
        // WebGL renderer priority instead of running MediaPipe back-to-back.
        const loop = async () => {
          if (stopped || !tracker) return;
          const minIntervalMs = 1000 / Math.max(1, handFpsRef.current);
          const now = performance.now();
          if (!document.hidden && videoElement.readyState >= 2 && now - lastSendAt >= minIntervalMs) {
            lastSendAt = now;
            sendStartedAt = performance.now();
            try {
              await tracker.detect(videoElement, now);
            } catch (err) {
              if (!stopped) console.error('[HandController] detect failed:', err);
            }
          }
          if (stopped) return;
          // MediaPipe stays rAF-synchronised so the 3D renderer keeps priority.
          rafId = requestAnimationFrame(loop);
        };
        rafId = requestAnimationFrame(loop);
      } catch (err) {
        if (stopped) return;
        console.error('[HandController] camera/tracker init failed:', err);
        const message = cameraErrorMessage(err);
        setCameraError(message);
        stats.status = 'error';
        stats.error = message;
        emitStats(true);
      }
    };

    void start();

    return () => {
      stopped = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      if (videoElement) {
        videoElement.srcObject = null;
      }
      if (tracker) {
        void tracker.close();
        tracker = null;
      }
    };
    // Callbacks are read through refs on purpose: gesture/state updates must not
    // restart the camera. Only activation and capture settings may reinitialize.
  }, [active, trackerKind, cameraWidth, cameraHeight]);

  // ---- RKNN NPU native-camera mode ----
  // The Python service owns V4L2 capture + NPU inference. The page only polls
  // the tiny /state JSON for landmarks and shows the MJPEG preview via <img>.
  useEffect(() => {
    if (!active || trackerKind !== 'rknn') return;
    const canvasElement = canvasRef.current;
    const imgElement = previewImgRef.current;
    if (!canvasElement || !imgElement) return;

    let stopped = false;
    let timerId: number | null = null;
    let lastSeq = -1;
    let lastStatsEmit = 0;
    const stabilizer = new GestureStabilizer({ confirmFrames: 3, minHoldMs: 350, lostFrames: 5 });
    const stats: HandStats = { ...EMPTY_HAND_STATS, confirmTarget: stabilizer.confirmTarget, status: 'starting' };
    canvasElement.width = 640;
    canvasElement.height = 480;
    const base = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}rknn`;

    const emitStats = (force = false) => {
      const now = performance.now();
      if (!force && now - lastStatsEmit < STATS_EMIT_INTERVAL_MS) return;
      lastStatsEmit = now;
      if (stopped) return;
      callbacksRef.current.onStats?.({ ...stats });
    };

    const start = async () => {
      setCameraError(null);
      stats.status = 'starting';
      emitStats(true);
      try {
        const hres = await fetch(`${base}/health`, { cache: 'no-store' });
        const info = await hres.json().catch(() => ({}));
        if (!hres.ok || !info.ok) {
          throw new Error(info.error || info.camera?.error || `RKNN service not ready (HTTP ${hres.status})`);
        }
        if (stopped) return;
        imgElement.src = `${base}/stream.mjpg?t=${Date.now()}`;

        const poll = async () => {
          if (stopped) return;
          try {
            const res = await fetch(`${base}/state`, { cache: 'no-store' });
            const data = await res.json();
            if (!res.ok || data.ok === false) throw new Error(data.error || `state HTTP ${res.status}`);
            if (typeof data.seq === 'number' && data.seq !== lastSeq) {
              lastSeq = data.seq;
              const now = performance.now();
              const lm: LandmarkPoint[] | null =
                data.hand_present && Array.isArray(data.landmarks) ? data.landmarks : null;
              const result = stabilizer.update(lm, now);
              if (result.justChanged && result.stableGesture && result.stableGesture !== GestureType.NONE) {
                callbacksRef.current.onGestureChange(result.stableGesture);
              }
              if (!hidePreviewRef.current) drawSkeleton(canvasElement, lm);
              stats.handPresent = result.handPresent;
              stats.confidence = result.confidence;
              stats.extendedFingers = result.extendedFingers;
              stats.palmSize = result.palmSize;
              stats.rawGesture = result.rawGesture;
              stats.confirmProgress = result.confirmProgress;
              stats.confirmTarget = result.confirmTarget;
              stats.detectionFps = Number(data.fps || data.camera_fps || 0);
              stats.inferenceMs = Number(data.infer_ms || 0);
              stats.status = 'running';
              stats.error = undefined;
              emitStats(result.justChanged);
            }
          } catch (err) {
            if (!stopped) {
              stats.detectionFps = 0;
              stats.status = 'error';
              stats.error = err instanceof Error ? err.message : String(err);
              emitStats(true);
            }
          }
          if (!stopped) timerId = window.setTimeout(poll, NATIVE_STATE_POLL_MS);
        };
        void poll();
      } catch (err) {
        if (stopped) return;
        const message = err instanceof Error ? err.message : String(err);
        setCameraError(`RKNN NPU service failed: ${message}`);
        stats.status = 'error';
        stats.error = message;
        emitStats(true);
      }
    };
    void start();

    return () => {
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
      imgElement.removeAttribute('src');
    };
  }, [active, trackerKind]);

  if (!active) return null;

  // When inactive this component returns null; active keeps video mounted even
  // while the HUD is hidden so gesture control continues during clean recordings.
  return (
    <div className="relative w-56 h-40 md:w-64 md:h-44 border border-gold/40 rounded-xl overflow-hidden bg-black/60 shadow-[0_0_24px_rgba(255,215,0,0.16)]">
      {trackerKind !== 'rknn' && (
        <video
          ref={videoRef}
          className="absolute inset-0 w-full h-full object-cover transform -scale-x-100"
          playsInline
          muted
        />
      )}
      <img
        ref={previewImgRef}
        alt=""
        className={`absolute inset-0 w-full h-full object-cover transform -scale-x-100 ${trackerKind === 'rknn' ? '' : 'hidden'}`}
      />
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full object-cover transform -scale-x-100"
        width={320}
        height={240}
      />
      <div className="absolute top-2 left-2 flex items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse-dot" />
        <span className="text-[10px] tracking-[0.18em] text-white/80 font-mono">SENSOR VIEW</span>
      </div>
      {!cameraError && (
        <div className="absolute top-2 right-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-gold/90 font-mono">
          21 LANDMARKS
        </div>
      )}
      {cameraError && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-3 text-center text-xs leading-relaxed text-red-300">
          {cameraError}
        </div>
      )}
    </div>
  );
};

export default HandController;
