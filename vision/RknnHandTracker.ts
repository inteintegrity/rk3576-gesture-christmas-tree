import { HandFrameListener, HandTracker, HandTrackerOptions } from './HandTracker';
import { LandmarkPoint } from '../utils/gestureClassifier';

interface RknnInferResponse {
  ok?: boolean;
  landmarks?: LandmarkPoint[] | null;
  handedness?: string;
  infer_ms?: number;
  error?: string;
}

/**
 * RKNN backend: the browser keeps ownership of the USB camera (getUserMedia),
 * encodes a small JPEG frame (480x360) and POSTs it to the local same-origin
 * `/rknn/infer` endpoint. The static server proxies `/rknn/*` to the native
 * RKNN NPU helper (rknn/hand_service.py, 127.0.0.1:8765), which returns the
 * 21 landmarks. This keeps camera permissions/preview logic unchanged.
 */
export class RknnHandTracker implements HandTracker {
  readonly kind = 'rknn' as const;
  readonly backendLabel = 'RKNN NPU (RKNPU2 palm + hand landmark)';

  private readonly endpoint: string;
  private onFrame: HandFrameListener | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  // Match the camera's native 640x480 resolution so the palm ROI crop sent to
  // the landmark model has the same detail as the original MediaPipe pipeline.
  // Raw RGBA avoids JPEG encoding on the main thread (~1.2 MB per frame on localhost).
  private readonly width = 640;
  private readonly height = 480;
  lastNativeInferMs = 0;

  constructor(options: HandTrackerOptions = {}) {
    const base = options.assetBaseUrl ?? import.meta.env.BASE_URL ?? '/';
    this.endpoint = `${base.replace(/\/?$/, '/')}rknn`;
  }

  async initialize(onFrame: HandFrameListener): Promise<void> {
    this.onFrame = onFrame;
    const res = await fetch(`${this.endpoint}/health`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`RKNN native service is not ready (HTTP ${res.status}). Start it with ./start.sh (TRACKER=rknn).`);
    }
    const info = (await res.json()) as { ok?: boolean; backend?: string; error?: string };
    if (!info.ok) {
      throw new Error(info.error || 'RKNN native service health check failed.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    this.canvas = canvas;
    // Keep the canvas GPU-accelerated for fast drawImage(video); getImageData is
    // only 691 KB at 480x360 and measured faster overall than a CPU-backed canvas.
    this.ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
    if (!this.ctx) throw new Error('Failed to create 2D canvas for RKNN frame capture.');
  }

  async detect(video: HTMLVideoElement, _timestampMs: number): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) throw new Error('RknnHandTracker not initialized');
    ctx.drawImage(video, 0, 0, this.width, this.height);
    // Raw RGBA avoids async JPEG encoding (toBlob) and JPEG decode; localhost
    // upload is ~307 KB which is negligible compared with the CPU encode cost.
    const rgba = ctx.getImageData(0, 0, this.width, this.height).data;
    const res = await fetch(`${this.endpoint}/infer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Pixel-Format': 'rgba',
        'X-Frame-Width': String(this.width),
        'X-Frame-Height': String(this.height),
      },
      body: rgba,
      cache: 'no-store',
    });
    let data: RknnInferResponse;
    try {
      data = (await res.json()) as RknnInferResponse;
    } catch {
      throw new Error(`RKNN service returned HTTP ${res.status}`);
    }
    if (!res.ok || data.error) {
      throw new Error(data.error || `RKNN inference failed (HTTP ${res.status})`);
    }
    this.lastNativeInferMs = data.infer_ms ?? 0;
    this.onFrame?.({
      landmarks: data.landmarks ?? null,
      handedness: data.handedness,
      // Draw the live browser camera frame locally, like the MediaPipe path.
      image: video,
    });
  }

  async close(): Promise<void> {
    this.onFrame = null;
    this.canvas = null;
    this.ctx = null;
  }
}
