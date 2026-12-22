import { GestureType } from '../types';

export interface LandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

export interface RawGestureResult {
  gesture: GestureType;
  /** 1 = fully open, 0 = fully closed, based on four non-thumb fingers. */
  openScore: number;
  confidence: number;
  extendedFingers: number;
  curledFingers: number;
  palmSize: number;
  fingerScores: [number, number, number, number];
  palmUnits: PalmUnitPoint[];
}

export interface PalmUnitPoint {
  x: number;
  y: number;
  z: number;
}

export interface ClassifierOptions {
  /** Per-finger score above which a finger counts as extended. */
  fingerOpenThreshold?: number;
  /** Minimum average score and extended finger count for an OPEN candidate. */
  openScoreThreshold?: number;
  /** Maximum average score and maximum extended count for a CLOSED candidate. */
  closedScoreThreshold?: number;
  /** Consecutive raw frames required before changing the stable gesture. */
  confirmFrames?: number;
  /** Minimum time between two stable gesture switches (debounce). */
  minHoldMs?: number;
  /** Consecutive frames without a hand before handPresent becomes false. */
  lostFrames?: number;
}

export interface StableGestureResult {
  gesture: GestureType;
  stableGesture: GestureType | null;
  rawGesture: GestureType;
  handPresent: boolean;
  justChanged: boolean;
  confidence: number;
  extendedFingers: number;
  palmSize: number;
  confirmProgress: number;
  confirmTarget: number;
  openScore: number;
}

const FINGER_JOINTS = [
  { mcp: 5, pip: 6, tip: 8 }, // index
  { mcp: 9, pip: 10, tip: 12 }, // middle
  { mcp: 13, pip: 14, tip: 16 }, // ring
  { mcp: 17, pip: 18, tip: 20 }, // pinky
] as const;

const WRIST = 0;
const MCP_ANCHORS = [5, 9, 13, 17] as const;

const DEFAULTS: Required<ClassifierOptions> = {
  fingerOpenThreshold: 0.5,
  openScoreThreshold: 0.62,
  closedScoreThreshold: 0.3,
  confirmFrames: 3,
  minHoldMs: 350,
  lostFrames: 5,
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function dist2D(a: LandmarkPoint, b: LandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Normalize landmarks relative to wrist and palm size.
 * After this transform all distances are in "palm units", so moving the hand
 * toward/away from the camera does not change the feature distribution.
 */
export function normalizeByPalm(landmarks: LandmarkPoint[]): { points: PalmUnitPoint[]; palmSize: number } {
  if (landmarks.length < 21) {
    return { points: [], palmSize: 0 };
  }
  const wrist = landmarks[WRIST];
  const palmSize =
    MCP_ANCHORS.reduce((sum, idx) => sum + dist2D(landmarks[idx], wrist), 0) / MCP_ANCHORS.length;
  const safePalm = Math.max(palmSize, 1e-4);
  const points: PalmUnitPoint[] = landmarks.map((p) => ({
    x: (p.x - wrist.x) / safePalm,
    y: (p.y - wrist.y) / safePalm,
    z: ((p.z ?? 0) - (wrist.z ?? 0)) / safePalm,
  }));
  return { points, palmSize };
}

function distPalm(a: PalmUnitPoint, b: PalmUnitPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Per-frame, scale-invariant gesture classification.
 * OPEN: all four non-thumb fingers extended. CLOSED: all four curled.
 * Partial gestures (pointing, victory, thumbs-up) intentionally return NONE.
 */
export function classifyHandLandmarks(landmarks: LandmarkPoint[] | null | undefined): RawGestureResult {
  const empty: RawGestureResult = {
    gesture: GestureType.NONE,
    openScore: 0,
    confidence: 0,
    extendedFingers: 0,
    curledFingers: 0,
    palmSize: 0,
    fingerScores: [0, 0, 0, 0],
    palmUnits: [],
  };
  if (!landmarks || landmarks.length < 21) return empty;

  const { points, palmSize } = normalizeByPalm(landmarks);
  if (!Number.isFinite(palmSize) || palmSize <= 1e-4) return empty;

  const wrist = points[WRIST];
  const scores: [number, number, number, number] = [0, 0, 0, 0];

  FINGER_JOINTS.forEach(({ mcp, pip, tip }, i) => {
    const tipToWrist = distPalm(points[tip], wrist);
    const pipToWrist = Math.max(distPalm(points[pip], wrist), 1e-4);
    // Extension ratio: >1 when the fingertip is farther from the wrist than the PIP joint.
    // Open hand: ~1.35-1.45; fist: ~0.65-0.76 (independent of hand distance).
    const extensionRatio = tipToWrist / pipToWrist;
    const ratioScore = clamp01((extensionRatio - 0.86) / (1.22 - 0.86));
    // Distance from fingertip to its MCP joint in palm units (not an absolute pixel distance).
    const tipToMcp = distPalm(points[tip], points[mcp]);
    const reachScore = clamp01((tipToMcp - 0.42) / (0.95 - 0.42));
    scores[i] = 0.55 * ratioScore + 0.45 * reachScore;
  });

  const openScore = (scores[0] + scores[1] + scores[2] + scores[3]) / 4;
  const extendedFingers = scores.filter((s) => s >= DEFAULTS.fingerOpenThreshold).length;
  const curledFingers = scores.filter((s) => s <= DEFAULTS.closedScoreThreshold).length;

  // Thumbs-up is geometrically a curled hand plus an extended thumb. Reject it
  // as a fist when the thumb sticks out (palm-normalized, so scale invariant).
  const thumbToPinkyMcp = distPalm(points[4], points[17]);
  const thumbToIndexMcp = distPalm(points[4], points[9]);
  const thumbStickingOut = thumbToPinkyMcp > 1.25 && thumbToIndexMcp > 0.9;

  let gesture = GestureType.NONE;
  let confidence = 0;
  if (extendedFingers === 4 && openScore >= DEFAULTS.openScoreThreshold) {
    gesture = GestureType.OPEN;
    confidence = clamp01(0.5 + ((openScore - DEFAULTS.openScoreThreshold) / (1 - DEFAULTS.openScoreThreshold)) * 0.5);
  } else if (
    extendedFingers === 0 &&
    curledFingers === 4 &&
    openScore <= DEFAULTS.closedScoreThreshold &&
    !thumbStickingOut
  ) {
    gesture = GestureType.CLOSED;
    confidence = clamp01(
      0.5 + ((DEFAULTS.closedScoreThreshold - openScore) / DEFAULTS.closedScoreThreshold) * 0.5,
    );
  } else {
    // Continuous confidence for the closest gesture, used only for HUD feedback.
    confidence = openScore >= 0.5 ? openScore : 1 - openScore;
  }

  return {
    gesture,
    openScore,
    confidence,
    extendedFingers,
    curledFingers,
    palmSize,
    fingerScores: scores,
    palmUnits: points,
  };
}

/**
 * Temporal filter: requires N consecutive identical raw frames and enforces a
 * minimum hold time between state changes (debounce). Brief hand loss keeps the
 * last stable gesture so the 3D scene does not flicker.
 */
export class GestureStabilizer {
  private readonly opts: Required<ClassifierOptions>;
  private stable: GestureType | null = null;
  private candidate: GestureType = GestureType.NONE;
  private candidateFrames = 0;
  private lastSwitchAt = -Infinity;
  private missingFrames = 0;
  private lastRaw: RawGestureResult | null = null;

  constructor(options: ClassifierOptions = {}) {
    this.opts = { ...DEFAULTS, ...options };
  }

  get confirmTarget(): number {
    return this.opts.confirmFrames;
  }

  reset(): void {
    this.stable = null;
    this.candidate = GestureType.NONE;
    this.candidateFrames = 0;
    this.lastSwitchAt = -Infinity;
    this.missingFrames = 0;
    this.lastRaw = null;
  }

  update(landmarks: LandmarkPoint[] | null | undefined, nowMs: number): StableGestureResult {
    if (!landmarks || landmarks.length < 21) {
      this.missingFrames++;
      this.candidate = GestureType.NONE;
      this.candidateFrames = 0;
      this.lastRaw = null;
      const handPresent = this.missingFrames <= this.opts.lostFrames;
      return {
        gesture: this.stable ?? GestureType.NONE,
        stableGesture: this.stable,
        rawGesture: GestureType.NONE,
        handPresent: false,
        justChanged: false,
        confidence: 0,
        extendedFingers: 0,
        palmSize: 0,
        confirmProgress: 0,
        confirmTarget: this.opts.confirmFrames,
        openScore: 0,
      };
    }

    this.missingFrames = 0;
    const raw = classifyHandLandmarks(landmarks);
    this.lastRaw = raw;

    if (raw.gesture === GestureType.NONE) {
      this.candidate = GestureType.NONE;
      this.candidateFrames = 0;
    } else if (raw.gesture === this.candidate) {
      this.candidateFrames++;
    } else {
      this.candidate = raw.gesture;
      this.candidateFrames = 1;
    }

    let justChanged = false;
    const candidateReady = this.candidate !== GestureType.NONE && this.candidateFrames >= this.opts.confirmFrames;
    const holdElapsed = nowMs - this.lastSwitchAt >= this.opts.minHoldMs;
    if (candidateReady && this.candidate !== this.stable && holdElapsed) {
      this.stable = this.candidate;
      this.lastSwitchAt = nowMs;
      justChanged = true;
    }

    return {
      gesture: this.stable ?? GestureType.NONE,
      stableGesture: this.stable,
      rawGesture: raw.gesture,
      handPresent: true,
      justChanged,
      confidence: raw.confidence,
      extendedFingers: raw.extendedFingers,
      palmSize: raw.palmSize,
      confirmProgress: Math.min(this.candidateFrames, this.opts.confirmFrames),
      confirmTarget: this.opts.confirmFrames,
      openScore: raw.openScore,
    };
  }
}
