import mpHands from '@mediapipe/hands';
import { HandFrameListener, HandTracker, HandTrackerOptions } from './HandTracker';
import { LandmarkPoint } from '../utils/gestureClassifier';

type HandsResults = {
  multiHandLandmarks?: LandmarkPoint[][];
  multiHandedness?: Array<{ label?: string; score?: number }>;
  image?: CanvasImageSource;
};

/**
 * MediaPipe Hands adapter. All WASM/model assets are served from
 * public/mediapipe/hands (copied by scripts/vendor-assets.mjs), so no CDN or
 * network connection is needed at runtime. This backend runs on the CPU.
 */
export class MediaPipeHandTracker implements HandTracker {
  readonly kind = 'mediapipe' as const;
  readonly backendLabel = 'MediaPipe Hands (CPU, lite)';

  private hands: any = null;
  private readonly options: HandTrackerOptions;
  private onFrame: HandFrameListener | null = null;

  constructor(options: HandTrackerOptions = {}) {
    this.options = options;
  }

  async initialize(onFrame: HandFrameListener): Promise<void> {
    this.onFrame = onFrame;
    const handsPkg = mpHands as any;
    const HandsClass = handsPkg.Hands || handsPkg.default?.Hands || handsPkg.default || handsPkg;
    if (typeof HandsClass !== 'function') {
      throw new Error('Failed to load MediaPipe Hands class from local bundle.');
    }

    const assetBase = this.options.assetBaseUrl ?? import.meta.env.BASE_URL ?? '/';
    const base = (
      this.options.locateBaseUrl ??
      new URL(`${assetBase.replace(/\/?$/, '/')}mediapipe/hands/`, window.location.href).href
    ).replace(/\/?$/, '/');
    const hands = new HandsClass({
      locateFile: (file: string) => `${base}${file}`,
    });
    hands.setOptions({
      maxNumHands: this.options.maxNumHands ?? 1,
      modelComplexity: this.options.modelComplexity ?? 0,
      minDetectionConfidence: this.options.minDetectionConfidence ?? 0.5,
      minTrackingConfidence: this.options.minTrackingConfidence ?? 0.5,
    });
    hands.onResults((results: HandsResults) => {
      const landmarks = results.multiHandLandmarks?.[0] ?? null;
      this.onFrame?.({
        landmarks,
        handedness: results.multiHandedness?.[0]?.label,
        image: results.image ?? null,
      });
    });
    await hands.initialize();
    this.hands = hands;
  }

  async detect(video: HTMLVideoElement, _timestampMs: number): Promise<void> {
    if (!this.hands) throw new Error('MediaPipeHandTracker not initialized');
    await this.hands.send({ image: video });
  }

  async close(): Promise<void> {
    const hands = this.hands;
    this.hands = null;
    this.onFrame = null;
    if (hands?.close) {
      try {
        await hands.close();
      } catch {
        // MediaPipe can reject close() while shutting down; safe to ignore.
      }
    }
  }
}
