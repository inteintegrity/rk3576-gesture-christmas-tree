export enum GestureType {
  NONE = 'NONE',
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
}

export type QualityLevel = 'performance' | 'balanced' | 'high' | 'ultra';

export type HandTrackerKind = 'mediapipe' | 'rknn';

export interface QualityProfile {
  label: string;
  particleCount: number;
  renderScale: number;
  bloomIntensity: number;
  bloomRadius: number;
  bloomThreshold: number;
  handFps: number;
  cameraWidth: number;
  cameraHeight: number;
}

export interface RuntimeConfig extends QualityProfile {
  quality: QualityLevel;
  showHud: boolean;
  autostart: boolean;
  tracker: HandTrackerKind;
  /** Diagnostic switch (?track=0) to benchmark rendering without hand inference. */
  tracking: boolean;
  /** Use the local HDR environment map (?hdr=0 disables it for profiling). */
  useHdr: boolean;
}

export interface HandStats {
  /** Completed MediaPipe detections per second, measured over a rolling window. */
  detectionFps: number;
  /** Average hands.send() round-trip in milliseconds. */
  inferenceMs: number;
  /** True when at least one hand is visible in the latest detected frame. */
  handPresent: boolean;
  /** Smoothed confidence of the current raw candidate (0..1). */
  confidence: number;
  /** Number of the four non-thumb fingers classified as extended (0..4). */
  extendedFingers: number;
  /** Palm size in normalized image coordinates (for debugging scale invariance). */
  palmSize: number;
  /** Current raw per-frame classification before temporal filtering. */
  rawGesture: GestureType;
  /** Number of consecutive frames supporting the current raw gesture. */
  confirmProgress: number;
  confirmTarget: number;
  /** Short status string shown in the camera card. */
  status: 'starting' | 'running' | 'error';
  error?: string;
}

export const EMPTY_HAND_STATS: HandStats = {
  detectionFps: 0,
  inferenceMs: 0,
  handPresent: false,
  confidence: 0,
  extendedFingers: 0,
  palmSize: 0,
  rawGesture: GestureType.NONE,
  confirmProgress: 0,
  confirmTarget: 3,
  status: 'starting',
};

export interface HandControllerProps {
  onGestureChange: (gesture: GestureType) => void;
  onStats?: (stats: HandStats) => void;
  active: boolean;
  config: RuntimeConfig;
  /** Hide the visual camera card while keeping tracking active. */
  hidePreview?: boolean;
}

export interface RenderStats {
  fps: number;
  frameCount: number;
  drawCalls?: number;
}
