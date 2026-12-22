import { HandFrameListener, HandTracker } from './HandTracker';

/**
 * Extension point for a future RKNN (RK3576 NPU) hand detector + landmark
 * model. It is intentionally NOT implemented in phase 1: running the app with
 * ?tracker=rknn reports this error and never claims NPU inference. To enable
 * it later, implement initialize/detect/close (e.g. via a local native helper
 * or WebSocket bridge that runs RKNN Runtime) and register it in createHandTracker.
 */
export class RknnHandTracker implements HandTracker {
  readonly kind = 'rknn' as const;
  readonly backendLabel = 'RKNN (not implemented)';

  async initialize(_onFrame: HandFrameListener): Promise<void> {
    throw new Error('RKNN hand tracker is not implemented. Phase 1 uses MediaPipe on CPU.');
  }

  async detect(_video: HTMLVideoElement, _timestampMs: number): Promise<void> {
    throw new Error('RKNN hand tracker is not implemented.');
  }

  async close(): Promise<void> {
    // No resources to release.
  }
}
