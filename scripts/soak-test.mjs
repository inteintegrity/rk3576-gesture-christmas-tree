#!/usr/bin/env node
/**
 * Real on-device soak test: samples the running kiosk page over CDP plus Linux
 * CPU/GPU/memory counters. No synthetic values are generated; if the page is
 * unreachable or an error occurs it is recorded in the CSV/summary.
 *
 * Usage: node scripts/soak-test.mjs --minutes 30 --interval 5 --port 9222
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = { minutes: 30, seconds: 0, interval: 5, port: 9222, profile: '.runtime/chrome-profile', out: '' };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--minutes') args.minutes = Number(process.argv[++i]);
  else if (a === '--seconds') args.seconds = Number(process.argv[++i]);
  else if (a === '--interval') args.interval = Number(process.argv[++i]);
  else if (a === '--port') args.port = Number(process.argv[++i]);
  else if (a === '--profile') args.profile = process.argv[++i];
  else if (a === '--out') args.out = process.argv[++i];
}
const durationSec = args.seconds > 0 ? args.seconds : args.minutes * 60;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(ROOT, 'benchmarks');
fs.mkdirSync(outDir, { recursive: true });
const csvPath = args.out || path.join(outDir, `soak-${stamp}.csv`);
const summaryPath = csvPath.replace(/\.csv$/, '.summary.json');
const profileAbs = path.resolve(ROOT, args.profile);

const PAGE_SIZE = 4096;
let CLK_TCK = 100;
try {
  CLK_TCK = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()) || 100;
} catch {
  /* default 100 */
}

function readText(p, fallback = '') {
  try {
    return fs.readFileSync(p, 'utf8').trim();
  } catch {
    return fallback;
  }
}

function readCpuTimes() {
  try {
    return os.cpus().map((c) => {
      const t = c.times;
      return { idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq };
    });
  } catch {
    return [];
  }
}

function cpuBusyPct(prev, cur) {
  if (!prev.length || prev.length !== cur.length) return NaN;
  let idle = 0;
  let total = 0;
  for (let i = 0; i < prev.length; i++) {
    idle += cur[i].idle - prev[i].idle;
    total += cur[i].total - prev[i].total;
  }
  return total > 0 ? +(((total - idle) / total) * 100).toFixed(1) : NaN;
}

function getChromiumProcs() {
  const procs = [];
  let entries = [];
  try {
    entries = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  } catch {
    return procs;
  }
  for (const pid of entries) {
    const cmd = readText(`/proc/${pid}/cmdline`).replace(/\0/g, ' ');
    if (!cmd || !cmd.includes(profileAbs)) continue;
    if (!cmd.includes('chromium') && !cmd.includes('chrome')) continue;
    const stat = readText(`/proc/${pid}/stat`);
    const close = stat.lastIndexOf(')');
    if (close < 0) continue;
    const parts = stat.slice(close + 2).split(' ');
    // parts[11] = utime, parts[12] = stime (after comm field), parts[21] = rss pages
    const utime = Number(parts[11]) || 0;
    const stime = Number(parts[12]) || 0;
    const rssPages = Number(parts[21]) || 0;
    procs.push({ pid: Number(pid), ticks: utime + stime, rssMB: (rssPages * PAGE_SIZE) / (1024 * 1024) });
  }
  return procs;
}

function readGpu() {
  const loadRaw = readText('/sys/class/devfreq/27800000.gpu/load');
  const freqRaw = readText('/sys/class/devfreq/27800000.gpu/cur_freq');
  const m = loadRaw.match(/^(\d+)/);
  return {
    gpuLoadPct: m ? Number(m[1]) : NaN,
    gpuFreqMHz: freqRaw ? Math.round(Number(freqRaw) / 1e6) : NaN,
  };
}

function readTemp() {
  const base = '/sys/class/thermal';
  try {
    for (const z of fs.readdirSync(base)) {
      if (!z.startsWith('thermal_zone')) continue;
      if (readText(`${base}/${z}/type`) === 'gpu-thermal') {
        const t = Number(readText(`${base}/${z}/temp`));
        return Number.isFinite(t) ? +(t / 1000).toFixed(1) : NaN;
      }
    }
  } catch {
    /* ignore */
  }
  return NaN;
}

function readMem() {
  const info = {};
  for (const line of readText('/proc/meminfo').split('\n')) {
    const m = line.match(/^(\w+):\s+(\d+)\s+kB/);
    if (m) info[m[1]] = Number(m[2]) / 1024;
  }
  return {
    memTotalMB: info.MemTotal ? +info.MemTotal.toFixed(0) : NaN,
    memAvailMB: info.MemAvailable ? +info.MemAvailable.toFixed(0) : NaN,
    memUsedMB: info.MemTotal && info.MemAvailable ? +(info.MemTotal - info.MemAvailable).toFixed(0) : NaN,
  };
}

async function getPageTarget() {
  const targets = await (await fetch(`http://127.0.0.1:${args.port}/json`)).json();
  return targets.find((t) => t.type === 'page' && t.url.startsWith('http://127.0.0.1'));
}

const target = await getPageTarget();
if (!target) {
  console.error(`No localhost app page found on CDP port ${args.port}. Start with REMOTE_DEBUG=1 ./start.sh`);
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
let msgId = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
  }
};
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

async function evalJson(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate failed');
  return r.result.value;
}

// Measures real browser rAF for `ms` and reads the HUD text in the same page.
async function samplePage(ms) {
  const expr = `(async()=>{
    const t0=performance.now(); let n=0,maxGap=0,last=t0;
    await new Promise(res=>{function f(t){n++;maxGap=Math.max(maxGap,t-last);last=t;if(t-t0<${ms})requestAnimationFrame(f);else res();}requestAnimationFrame(f);});
    const dt=(performance.now()-t0)/1000;
    const text=document.body.innerText;
    const grab=(label)=>{const m=text.match(new RegExp(label+'\\\\n([^\\\\n]+)'));return m?m[1].trim():'';};
    const c=document.querySelector('canvas');
    return {
      rafFps: +(n/dt).toFixed(1), maxGapMs: +maxGap.toFixed(1),
      hudRenderFps: parseFloat(grab('RENDER FPS')) || 0,
      handFps: parseFloat(grab('HAND FPS')) || 0,
      gesture: grab('GESTURE'),
      quality: grab('QUALITY') || (text.match(/\\n(BALANCED|PERFORMANCE|HIGH|ULTRA)\\n/)||[])[1] || '',
      infer: (text.match(/INFER\\s+([\\d.]+)\\s*ms/)||[])[1] || '',
      confirm: (text.match(/CONFIRM\\s+(\\d+\\/\\d+)/)||[])[1] || '',
      fingers: (text.match(/(\\d\\/4 FINGERS)/)||[])[1] || '',
      canvas: c ? c.width + 'x' + c.height : '',
      visibility: document.visibilityState,
      now: new Date().toISOString(),
      t: Date.now()
    };
  })()`;
  // Runtime.evaluate with returnByValue already returns a structured object here.
  return await evalJson(expr);
}

const header = [
  'sample', 'elapsed_s', 'timestamp', 'raf_fps', 'max_gap_ms', 'hud_render_fps', 'hand_fps', 'gesture',
  'infer_ms', 'confirm', 'fingers', 'canvas', 'visibility', 'chromium_cpu_pct', 'chromium_rss_mb',
  'gpu_load_pct', 'gpu_freq_mhz', 'gpu_temp_c', 'mem_used_mb', 'mem_avail_mb', 'sys_cpu_pct',
];
fs.writeFileSync(csvPath, header.join(',') + '\n');
console.log(`[soak] target=${target.url}`);
console.log(`[soak] duration=${durationSec}s interval=${args.interval}s csv=${csvPath}`);

const startedAt = Date.now();
const rows = [];
let prevCpu = readCpuTimes();
let prevProcTicks = new Map(getChromiumProcs().map((p) => [p.pid, p.ticks]));
let prevProcTime = Date.now();
let consecutiveErrors = 0;

for (let sample = 1; ; sample++) {
  const elapsed = (Date.now() - startedAt) / 1000;
  if (elapsed >= durationSec) break;
  const sampleStart = Date.now();
  const measureMs = Math.min(1500, Math.max(500, args.interval * 400));
  let page;
  let pageError = '';
  try {
    page = await samplePage(measureMs);
    consecutiveErrors = 0;
  } catch (err) {
    pageError = String(err.message || err);
    consecutiveErrors++;
    page = {
      rafFps: NaN, maxGapMs: NaN, hudRenderFps: NaN, handFps: NaN, gesture: 'PAGE_ERROR', quality: '',
      infer: '', confirm: '', fingers: '', canvas: '', visibility: 'error', now: new Date().toISOString(), t: Date.now(),
    };
    if (consecutiveErrors >= 3) {
      try {
        const fresh = await getPageTarget();
        if (fresh) console.error('[soak] page target still exists after error:', pageError);
      } catch {
        /* browser likely gone; keep recording errors until the loop ends */
      }
    }
  }

  const curCpu = readCpuTimes();
  const nowMs = Date.now();
  const procs = getChromiumProcs();
  const dtProc = Math.max(0.001, (nowMs - prevProcTime) / 1000);
  let cpuPct = 0;
  let rssMB = 0;
  const nextTicks = new Map();
  for (const p of procs) {
    rssMB += p.rssMB;
    const old = prevProcTicks.get(p.pid);
    if (old !== undefined) cpuPct += ((p.ticks - old) / CLK_TCK / dtProc) * 100;
    else cpuPct += p.ticks / CLK_TCK / Math.max(1, (nowMs - startedAt) / 1000) * 100;
    nextTicks.set(p.pid, p.ticks);
  }
  prevProcTicks = nextTicks;
  prevProcTime = nowMs;
  const sysCpu = cpuBusyPct(prevCpu, curCpu);
  prevCpu = curCpu;
  const gpu = readGpu();
  const mem = readMem();
  const gpuTemp = readTemp();

  const row = {
    sample,
    elapsed_s: +((nowMs - startedAt) / 1000).toFixed(1),
    timestamp: page.now,
    raf_fps: page.rafFps,
    max_gap_ms: page.maxGapMs,
    hud_render_fps: page.hudRenderFps,
    hand_fps: page.handFps,
    gesture: page.gesture,
    infer_ms: page.infer,
    confirm: page.confirm,
    fingers: page.fingers,
    canvas: page.canvas,
    visibility: pageError ? `error:${pageError}` : page.visibility,
    chromium_cpu_pct: +cpuPct.toFixed(1),
    chromium_rss_mb: +rssMB.toFixed(0),
    gpu_load_pct: gpu.gpuLoadPct,
    gpu_freq_mhz: gpu.gpuFreqMHz,
    gpu_temp_c: gpuTemp,
    mem_used_mb: mem.memUsedMB,
    mem_avail_mb: mem.memAvailMB,
    sys_cpu_pct: sysCpu,
  };
  rows.push(row);
  fs.appendFileSync(csvPath, header.map((k) => JSON.stringify(row[k] ?? '')).join(',') + '\n');
  console.log(
    `[soak] #${sample} t=${row.elapsed_s}s rAF=${row.raf_fps} hud=${row.hud_render_fps} hand=${row.hand_fps} gesture=${row.gesture} ` +
      `chromeCPU=${row.chromium_cpu_pct}% rss=${row.chromium_rss_mb}MB gpu=${row.gpu_load_pct}% ${row.gpu_freq_mhz}MHz temp=${row.gpu_temp_c}C ` +
      `sysCPU=${row.sys_cpu_pct}% memUsed=${row.mem_used_mb}MB${pageError ? ' ERROR=' + pageError : ''}`,
  );

  const spent = Date.now() - sampleStart;
  const wait = Math.max(0, args.interval * 1000 - spent);
  if ((nowMs - startedAt) / 1000 + wait / 1000 >= durationSec) break;
  await new Promise((r) => setTimeout(r, wait));
}

function stats(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return { n: 0, avg: null, min: null, median: null, p5: null, max: null };
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1)))];
  return {
    n: v.length,
    avg: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2),
    min: +v[0].toFixed(2),
    p5: +q(0.05).toFixed(2),
    median: +q(0.5).toFixed(2),
    max: +v[v.length - 1].toFixed(2),
  };
}

const gestureCounts = {};
for (const r of rows) gestureCounts[r.gesture] = (gestureCounts[r.gesture] || 0) + 1;
const summary = {
  startedAt: new Date(startedAt).toISOString(),
  endedAt: new Date().toISOString(),
  durationSec: +((Date.now() - startedAt) / 1000).toFixed(1),
  samples: rows.length,
  page: target.url,
  userAgent: await evalJson('navigator.userAgent').catch(() => ''),
  gpuInfo: await evalJson(`(()=>{const c=document.createElement('canvas');const gl=c.getContext('webgl2');if(!gl)return 'none';const e=gl.getExtension('WEBGL_debug_renderer_info');return e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);})()`).catch(() => ''),
  metrics: {
    rafFps: stats(rows.map((r) => r.raf_fps)),
    hudRenderFps: stats(rows.map((r) => r.hud_render_fps)),
    handFps: stats(rows.map((r) => r.hand_fps)),
    maxGapMs: stats(rows.map((r) => r.max_gap_ms)),
    chromiumCpuPct: stats(rows.map((r) => r.chromium_cpu_pct)),
    chromiumRssMB: stats(rows.map((r) => r.chromium_rss_mb)),
    gpuLoadPct: stats(rows.map((r) => r.gpu_load_pct)),
    gpuTempC: stats(rows.map((r) => r.gpu_temp_c)),
    sysCpuPct: stats(rows.map((r) => r.sys_cpu_pct)),
    memUsedMB: stats(rows.map((r) => r.mem_used_mb)),
    memAvailMB: stats(rows.map((r) => r.mem_avail_mb)),
  },
  gestureCounts,
  errorSamples: rows.filter((r) => String(r.visibility).startsWith('error')).length,
  csv: csvPath,
};
fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n');
console.log('[soak] summary:', JSON.stringify(summary, null, 2));
console.log(`[soak] csv=${csvPath}`);
console.log(`[soak] summary=${summaryPath}`);
ws.close();
