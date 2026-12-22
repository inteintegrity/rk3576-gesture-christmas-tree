import test from 'node:test';
import assert from 'node:assert/strict';
import { GestureType } from '../types';
import {
  GestureStabilizer,
  LandmarkPoint,
  classifyHandLandmarks,
  normalizeByPalm,
} from '../utils/gestureClassifier';
import {
  fist,
  open_left_down,
  open_left_up,
  open_right_down,
  open_right_up,
  pointing_up,
  thumb_up,
  victory,
} from './fixtures/handLandmarks';

function scaleShape(points: LandmarkPoint[], factor: number): LandmarkPoint[] {
  const wrist = points[0];
  return points.map((p) => ({ x: wrist.x + (p.x - wrist.x) * factor, y: wrist.y + (p.y - wrist.y) * factor }));
}

function translate(points: LandmarkPoint[], dx: number, dy: number): LandmarkPoint[] {
  return points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

test('open-hand fixtures classify as OPEN', () => {
  for (const sample of [open_right_up, open_left_up, open_right_down, open_left_down]) {
    const r = classifyHandLandmarks(sample);
    assert.equal(r.gesture, GestureType.OPEN);
    assert.equal(r.extendedFingers, 4);
    assert.ok(r.openScore > 0.62, `openScore ${r.openScore}`);
    assert.ok(r.confidence >= 0.5);
  }
});

test('fist fixture classifies as CLOSED', () => {
  const r = classifyHandLandmarks(fist);
  assert.equal(r.gesture, GestureType.CLOSED);
  assert.equal(r.extendedFingers, 0);
  assert.equal(r.curledFingers, 4);
  assert.ok(r.openScore <= 0.3, `openScore ${r.openScore}`);
});

test('partial gestures (pointing, victory, thumbs-up) are rejected', () => {
  for (const sample of [pointing_up, victory, thumb_up]) {
    const r = classifyHandLandmarks(sample);
    assert.equal(r.gesture, GestureType.NONE);
  }
});

test('classification is invariant to hand distance (scale) and position', () => {
  for (const factor of [0.45, 0.7, 1.4, 2.2]) {
    const open = classifyHandLandmarks(scaleShape(open_right_up, factor));
    const closed = classifyHandLandmarks(scaleShape(fist, factor));
    assert.equal(open.gesture, GestureType.OPEN, `open scaled ${factor}`);
    assert.equal(closed.gesture, GestureType.CLOSED, `fist scaled ${factor}`);
    // Palm-normalized features stay stable across scales.
    assert.ok(Math.abs(open.openScore - classifyHandLandmarks(open_right_up).openScore) < 1e-6);
    assert.ok(Math.abs(closed.openScore - classifyHandLandmarks(fist).openScore) < 1e-6);
  }
  const movedOpen = classifyHandLandmarks(translate(open_right_up, 0.5, -0.3));
  const movedFist = classifyHandLandmarks(translate(fist, -0.2, 0.4));
  assert.equal(movedOpen.gesture, GestureType.OPEN);
  assert.equal(movedFist.gesture, GestureType.CLOSED);
});

test('normalizeByPalm uses relative palm size', () => {
  const { palmSize, points } = normalizeByPalm(fist);
  assert.ok(palmSize > 0.1 && palmSize < 0.6);
  assert.equal(points.length, 21);
  assert.ok(Math.abs(points[0].x) < 1e-9 && Math.abs(points[0].y) < 1e-9);
  const scaled = normalizeByPalm(scaleShape(fist, 2));
  assert.ok(Math.abs(scaled.palmSize - palmSize * 2) < 1e-6);
  assert.ok(Math.abs(scaled.points[12].x - points[12].x) < 1e-6);
});

test('missing or malformed landmarks are NONE', () => {
  assert.equal(classifyHandLandmarks(null).gesture, GestureType.NONE);
  assert.equal(classifyHandLandmarks([]).gesture, GestureType.NONE);
  assert.equal(classifyHandLandmarks(fist.slice(0, 10)).gesture, GestureType.NONE);
});

test('stabilizer requires consecutive frames before switching', () => {
  const s = new GestureStabilizer({ confirmFrames: 3, minHoldMs: 350, lostFrames: 2 });
  // First candidate (OPEN) appears 3 times -> switch.
  assert.equal(s.update(open_right_up, 1000).justChanged, false);
  assert.equal(s.update(open_right_up, 1100).justChanged, false);
  const switched = s.update(open_right_up, 1200);
  assert.equal(switched.justChanged, true);
  assert.equal(switched.gesture, GestureType.OPEN);
  assert.equal(switched.confirmProgress, 3);

  // A single fist frame must not switch; two more consecutive frames do (after hold time).
  assert.equal(s.update(fist, 1300).gesture, GestureType.OPEN);
  assert.equal(s.update(fist, 1400).gesture, GestureType.OPEN);
  assert.equal(s.update(open_right_up, 1500).gesture, GestureType.OPEN);
  assert.equal(s.update(fist, 1600).gesture, GestureType.OPEN); // candidate restarts
  assert.equal(s.update(fist, 1700).gesture, GestureType.OPEN);
  const closed = s.update(fist, 1800);
  assert.equal(closed.gesture, GestureType.CLOSED);
  assert.equal(closed.justChanged, true);
});

test('stabilizer debounces rapid switches (minHoldMs) and clears pending on noise', () => {
  const s = new GestureStabilizer({ confirmFrames: 2, minHoldMs: 500, lostFrames: 2 });
  s.update(open_right_up, 0);
  s.update(open_right_up, 100);
  assert.equal(s.update(open_right_up, 200).gesture, GestureType.OPEN);

  // Confirmed fist arrives before 500 ms hold has elapsed: switch must wait.
  s.update(fist, 250);
  s.update(fist, 300);
  const held = s.update(fist, 350);
  assert.equal(held.gesture, GestureType.OPEN);
  assert.equal(held.justChanged, false);
  // Once the cooldown passes and the candidate is still stable, it switches.
  const later = s.update(fist, 720);
  assert.equal(later.gesture, GestureType.CLOSED);
  assert.equal(later.justChanged, true);
});

test('hand loss keeps the last stable gesture and clears candidate state', () => {
  const s = new GestureStabilizer({ confirmFrames: 2, minHoldMs: 0, lostFrames: 2 });
  s.update(fist, 0);
  assert.equal(s.update(fist, 100).gesture, GestureType.CLOSED);

  const lost = s.update(null, 200);
  assert.equal(lost.handPresent, false);
  assert.equal(lost.gesture, GestureType.CLOSED);
  assert.equal(lost.justChanged, false);

  // Regression: hand returns with open hand; needs full confirmation again.
  assert.equal(s.update(open_right_up, 300).gesture, GestureType.CLOSED);
  const back = s.update(open_right_up, 400);
  assert.equal(back.gesture, GestureType.OPEN);
  assert.equal(back.handPresent, true);
});

import { realClosedFist, realFistPhoto, realOpenPalm } from './fixtures/realImageLandmarks';

test('real MediaPipe outputs from hand photos classify correctly', () => {
  const open = classifyHandLandmarks(realOpenPalm);
  assert.equal(open.gesture, GestureType.OPEN);
  assert.equal(open.extendedFingers, 4);
  const fistA = classifyHandLandmarks(realClosedFist);
  const fistB = classifyHandLandmarks(realFistPhoto);
  assert.equal(fistA.gesture, GestureType.CLOSED);
  assert.equal(fistB.gesture, GestureType.CLOSED);
  assert.equal(fistA.extendedFingers, 0);
  assert.equal(fistB.extendedFingers, 0);
});
