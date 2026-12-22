import { QualityLevel, RuntimeConfig } from './types';

export const QUALITY_ORDER: QualityLevel[] = ['performance', 'balanced', 'high', 'ultra'];

/**
 * Profiles are tuned on reComputer RK3576 (Mali-G52 r1 MC3, Panfrost).
 * Particle morphing runs on the GPU; renderScale controls the internal WebGL
 * resolution relative to the 1920x1080 panel. Override any value with URL
 * parameters, e.g. ?quality=high&particles=3600&res=0.85&bloom=1.2&handfps=12
 */
type MutableConfigKey = 'quality' | 'showHud' | 'autostart' | 'tracker' | 'tracking' | 'useHdr';
export const QUALITY_PROFILES: Record<QualityLevel, { label: string } & Omit<RuntimeConfig, MutableConfigKey>> = {
  performance: {
    label: 'Performance',
    particleCount: 1100,
    renderScale: 0.55,
    bloomIntensity: 0.75,
    bloomRadius: 0.45,
    bloomThreshold: 0.14,
    handFps: 11,
    cameraWidth: 640,
    cameraHeight: 480,
  },
  balanced: {
    label: 'Balanced',
    particleCount: 1500,
    renderScale: 0.62,
    bloomIntensity: 0.85,
    bloomRadius: 0.5,
    bloomThreshold: 0.1,
    handFps: 11.5,
    cameraWidth: 640,
    cameraHeight: 480,
  },
  high: {
    label: 'High',
    particleCount: 2200,
    renderScale: 0.8,
    bloomIntensity: 1.15,
    bloomRadius: 0.55,
    bloomThreshold: 0.06,
    handFps: 12,
    cameraWidth: 640,
    cameraHeight: 480,
  },
  ultra: {
    label: 'Ultra',
    particleCount: 3000,
    renderScale: 1.0,
    bloomIntensity: 1.35,
    bloomRadius: 0.6,
    bloomThreshold: 0.04,
    handFps: 12,
    cameraWidth: 640,
    cameraHeight: 480,
  },
};

// Tuned on reComputer RK3576: default "balanced" sustains the dual target
// (render >= 30 FPS, hand detection >= 10 FPS). Press 4 for the original
// 3000-particle, full-resolution look when recording hero shots.
export const DEFAULT_QUALITY: QualityLevel = 'balanced';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseNumber(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null || value.trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return clamp(n, min, max);
}

function parseBool(value: string | null, fallback: boolean): boolean {
  if (value === null) return fallback;
  const v = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return fallback;
}

export function isQualityLevel(value: string | null): value is QualityLevel {
  return value !== null && (QUALITY_ORDER as string[]).includes(value);
}

/**
 * Resolve runtime configuration from URL query parameters.
 * Query keys: quality, particles, res, bloom, handfps, hud, autostart, tracker.
 */
export function resolveConfig(search: string = typeof window !== 'undefined' ? window.location.search : ''): RuntimeConfig {
  const params = new URLSearchParams(search);
  const qualityParam = params.get('quality');
  const quality: QualityLevel = isQualityLevel(qualityParam) ? qualityParam : DEFAULT_QUALITY;
  const p = QUALITY_PROFILES[quality];
  const tracker: RuntimeConfig['tracker'] = params.get('tracker') === 'rknn' ? 'rknn' : 'mediapipe';
  // The NPU backend is fast enough to track hands at 20 FPS while rendering at
  // 60 FPS; the CPU MediaPipe backend keeps the lower per-profile target.
  const defaultHandFps = tracker === 'rknn' ? Math.max(p.handFps, 20) : p.handFps;

  return {
    quality,
    label: p.label,
    particleCount: Math.round(parseNumber(params.get('particles'), p.particleCount, 400, 12000)),
    renderScale: parseNumber(params.get('res'), p.renderScale, 0.4, 1.25),
    bloomIntensity: parseNumber(params.get('bloom'), p.bloomIntensity, 0, 3),
    bloomRadius: parseNumber(params.get('bloomradius'), p.bloomRadius, 0, 1.5),
    bloomThreshold: parseNumber(params.get('bloomthreshold'), p.bloomThreshold, 0, 1),
    handFps: parseNumber(params.get('handfps'), defaultHandFps, 5, 30),
    cameraWidth: Math.round(parseNumber(params.get('camw'), p.cameraWidth, 320, 1280)),
    cameraHeight: Math.round(parseNumber(params.get('camh'), p.cameraHeight, 240, 720)),
    showHud: parseBool(params.get('hud'), true),
    autostart: parseBool(params.get('autostart'), false),
    tracker,
    tracking: parseBool(params.get('track'), true),
    useHdr: parseBool(params.get('hdr'), true),
  };
}

export function withQuality(config: RuntimeConfig, quality: QualityLevel): RuntimeConfig {
  const p = QUALITY_PROFILES[quality];
  return {
    ...config,
    ...p,
    handFps: config.tracker === 'rknn' ? Math.max(p.handFps, 20) : p.handFps,
    quality,
  };
}
