#!/usr/bin/env node
/**
 * Copy runtime assets that were previously fetched from CDNs into public/.
 * Idempotent: safe to run from install.sh on every deployment.
 */
import { cp, mkdir, readdir, stat, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const handsSrc = path.join(root, 'node_modules', '@mediapipe', 'hands');
const handsDst = path.join(root, 'public', 'mediapipe', 'hands');
const hdrDst = path.join(root, 'public', 'env', 'venice_sunset_1k.hdr');

const SKIP = new Set(['package.json', 'README.md', 'index.d.ts']);
const RUNTIME_EXT = /\.(js|wasm|data|binarypb|tflite)$/;

async function exists(p) {
  try { await access(p, constants.R_OK); return true; } catch { return false; }
}

async function main() {
  if (!(await exists(handsSrc))) {
    throw new Error(`MediaPipe package missing: ${handsSrc}. Run npm install first.`);
  }
  await mkdir(handsDst, { recursive: true });
  const entries = await readdir(handsSrc);
  let copied = 0;
  for (const name of entries) {
    if (SKIP.has(name) || !RUNTIME_EXT.test(name)) continue;
    const src = path.join(handsSrc, name);
    if (!(await stat(src)).isFile()) continue;
    await cp(src, path.join(handsDst, name));
    copied++;
  }
  if (copied === 0) throw new Error('No MediaPipe runtime files found to copy.');

  if (!(await exists(hdrDst))) {
    console.warn('[vendor-assets] HDR environment map not found:', hdrDst);
  }
  console.log(`[vendor-assets] MediaPipe Hands runtime ready in public/mediapipe/hands (${copied} files).`);
}

main().catch((err) => { console.error(err); process.exit(1); });
