import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_QUALITY, QUALITY_ORDER, QUALITY_PROFILES, resolveConfig, withQuality } from '../config';

test('default balanced profile targets RK3576 dual FPS goals', () => {
  const c = resolveConfig('');
  assert.equal(c.quality, DEFAULT_QUALITY);
  assert.equal(c.quality, 'balanced');
  assert.equal(c.particleCount, 1500);
  assert.equal(c.renderScale, 0.62);
  assert.ok(c.handFps >= 10);
  assert.equal(c.showHud, true);
  assert.equal(c.autostart, false);
  assert.equal(c.tracker, 'mediapipe');
});

test('query parameters override particles, resolution, bloom, HUD and autostart', () => {
  const c = resolveConfig('?quality=balanced&particles=2100&res=0.8&bloom=0.7&handfps=11&hud=0&autostart=1');
  assert.equal(c.quality, 'balanced');
  assert.equal(c.particleCount, 2100);
  assert.equal(c.renderScale, 0.8);
  assert.equal(c.bloomIntensity, 0.7);
  assert.equal(c.handFps, 11);
  assert.equal(c.showHud, false);
  assert.equal(c.autostart, true);
  assert.equal(c.cameraWidth, QUALITY_PROFILES.balanced.cameraWidth);
});

test('invalid values are clamped or fall back safely', () => {
  const c = resolveConfig('?quality=does-not-exist&particles=999999&res=-2&bloom=abc&handfps=1&tracker=rknn');
  assert.equal(c.quality, DEFAULT_QUALITY);
  assert.equal(c.particleCount, 12000);
  assert.equal(c.renderScale, 0.4);
  assert.equal(c.bloomIntensity, QUALITY_PROFILES[DEFAULT_QUALITY].bloomIntensity);
  assert.equal(c.handFps, 5);
  assert.equal(c.tracker, 'rknn');
});

test('quality profiles are ordered by increasing particle count', () => {
  const counts = QUALITY_ORDER.map((q) => QUALITY_PROFILES[q].particleCount);
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] > counts[i - 1]);
  const c = withQuality(resolveConfig('?hud=0'), 'performance');
  assert.equal(c.quality, 'performance');
  assert.equal(c.showHud, false);
  assert.equal(c.particleCount, QUALITY_PROFILES.performance.particleCount);
});

test('RKNN backend defaults to a 20 FPS hand target and keeps it across quality changes', () => {
  const c = resolveConfig('?tracker=rknn');
  assert.equal(c.tracker, 'rknn');
  assert.equal(c.handFps, 20);
  assert.equal(withQuality(c, 'performance').handFps, 20);
  assert.equal(withQuality(c, 'ultra').handFps, 20);
  assert.equal(resolveConfig('?tracker=rknn&handfps=14').handFps, 14);
});
