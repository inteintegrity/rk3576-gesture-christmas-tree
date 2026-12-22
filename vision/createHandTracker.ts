import { HandTrackerKind } from '../types';
import { HandTracker, HandTrackerOptions } from './HandTracker';
import { MediaPipeHandTracker } from './MediaPipeHandTracker';
import { RknnHandTracker } from './RknnHandTracker';

/**
 * Factory kept separate so alternative backends (e.g. RKNN NPU) plug in
 * without touching HandController.tsx. Phase 1 only ships MediaPipe (CPU).
 */
export function createHandTracker(kind: HandTrackerKind, options: HandTrackerOptions = {}): HandTracker {
  if (kind === 'rknn') return new RknnHandTracker();
  return new MediaPipeHandTracker(options);
}

export type { HandTracker, HandFrameResult, HandFrameListener } from './HandTracker';
