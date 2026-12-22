import { HandTrackerKind } from '../types';
import { LandmarkPoint } from '../utils/gestureClassifier';

/**
 * Stable boundary between the React UI and a hand-tracking backend.
 * Phase 1 ships MediaPipeHandTracker (CPU). RknnHandTracker is a stub that can
 * later implement the same contract without touching HandController.tsx.
 */
export interface HandFrameResult {
  /** 21 normalized landmarks for the primary hand, or null when no hand is visible. */
  landmarks: LandmarkPoint[] | null;
  handedness?: string;
  /** Input frame that was processed; drawn into the sensor preview. */
  image?: CanvasImageSource | null;
}

export type HandFrameListener = (frame: HandFrameResult) => void;

export interface HandTracker {
  readonly kind: HandTrackerKind;
  readonly backendLabel: string;
  initialize(onFrame: HandFrameListener): Promise<void>;
  /** Process one video frame. Resolves after onFrame has been invoked. */
  detect(video: HTMLVideoElement, timestampMs: number): Promise<void>;
  close(): Promise<void>;
}

export interface HandTrackerOptions {
  /** App base URL (e.g. "/") used to resolve local WASM/model assets. */
  assetBaseUrl?: string;
  locateBaseUrl?: string;
  maxNumHands?: number;
  modelComplexity?: 0 | 1;
  minDetectionConfidence?: number;
  minTrackingConfidence?: number;
}
