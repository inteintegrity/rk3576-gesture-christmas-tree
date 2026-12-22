#!/usr/bin/env node
/**
 * Called by start.sh after Chromium opens in windowed --app mode.
 * Uses the Fullscreen API with a synthetic user gesture via the local CDP port
 * so that:
 *   - the app starts fullscreen on the kiosk display, and
 *   - pressing F inside the app genuinely exits to a window (and F re-enters).
 *
 * With Chromium's --start-fullscreen flag the window is already OS-fullscreen
 * and document.fullscreenElement is null, so the in-app F key could never
 * return to a window. This helper makes F a real toggle.
 */
const args = { port: Number(process.env.KIOSK_DEBUG_PORT || 9229), timeoutMs: 20000 };
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === '--port') args.port = Number(process.argv[++i]);
  else if (process.argv[i] === '--timeout') args.timeoutMs = Number(process.argv[++i]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findTarget() {
  const targets = await (await fetch(`http://127.0.0.1:${args.port}/json`)).json();
  return targets.find(
    (t) =>
      t.type === 'page' &&
      (t.url.startsWith('http://127.0.0.1') || t.url.startsWith('https://127.0.0.1')),
  );
}

const start = Date.now();
let target = null;
while (Date.now() - start < args.timeoutMs) {
  try {
    target = await findTarget();
    if (target) break;
  } catch {
    // Chromium's DevTools endpoint is not ready yet.
  }
  await sleep(200);
}

if (!target) {
  console.error(`[kiosk] CDP page not found on port ${args.port} within ${args.timeoutMs} ms`);
  process.exit(1);
}

async function attemptFullscreen() {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('CDP WebSocket connection failed'));
  });

  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });

  try {
    const expression = `(async () => {
      if (document.readyState !== 'complete') {
        await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
      }
      if (document.fullscreenElement) return { ok: true, already: true };
      try {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        return { ok: Boolean(document.fullscreenElement) };
      } catch (err) {
        return { ok: false, error: String(err && err.message || err) };
      }
    })()`;
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      return { ok: false, retry: true, error: 'evaluation interrupted by navigation' };
    }
    const value = result.result?.value || { ok: false, error: 'empty result' };
    return value.ok
      ? value
      : {
          ...value,
          // "not granted" can happen while the freshly opened window is still
          // settling/camera initializes; retrying once the page is active works.
          retry: /context was destroyed|Cannot find context|navigat|not granted|user gesture|fullscreen/i.test(
            String(value.error),
          ),
        };
  } catch (err) {
    return { ok: false, retry: true, error: String(err.message || err) };
  } finally {
    ws.close();
  }
}

// The page may still be committing its first navigation; retry until load settles.
let finalResult = { ok: false, error: 'no attempt made' };
for (let attempt = 0; attempt < 10; attempt++) {
  finalResult = await attemptFullscreen();
  if (finalResult.ok) break;
  if (!finalResult.retry) break;
  await sleep(600);
  try {
    target = (await findTarget()) || target;
  } catch {
    // Keep the previous target.
  }
}

if (finalResult.ok) {
  console.log('[kiosk] fullscreen entered via Fullscreen API; F toggles fullscreen on/off.');
} else {
  console.error(`[kiosk] could not enter fullscreen automatically: ${finalResult.error || 'unknown error'}`);
  process.exitCode = 1;
}
