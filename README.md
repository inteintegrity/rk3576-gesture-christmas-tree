# Gesture-Controlled Christmas Tree Particles · reComputer RK3576

An offline, real-time hand-gesture controlled 3D Christmas tree built with **React + TypeScript + Three.js /
React Three Fiber + MediaPipe Hands**, reproduced and optimized on **Seeed reComputer RK3576** for a
Christmas promo video. The UI is English-only and includes **MERRY CHRISTMAS** and **Powered by reComputer RK3576**.

---

## Built with Omarchy's native AI agent

This reComputer RK3576 deployment and optimization was completed through **vibe coding** with the
**native AI agent built into Omarchy**, running directly on the board (Hyprland/Wayland). The agent
iterated on the React/Three.js scene, the MediaPipe gesture pipeline, offline asset vendoring, the
kiosk launcher and the RK3576 performance tuning, then verified the final build on device.

## Demo

On-device screen recording (7.8 MB, MP4):
[screenrecording-2026-12-22_16-40-23.mp4](docs/screenrecording-2026-12-22_16-40-23.mp4)

## 1. Features

- **Open hand** → particles explode into a rotating golden nebula.
- **Fist** → particles converge into the Christmas tree and light the golden top star.
- **Live camera view** with all **21 hand landmarks + skeleton**, current gesture, **render FPS** and **hand detection FPS**.
- Original **instanced gold dodecahedron particles**, **HDR environment reflections**, **Bloom** and **smooth morphing** preserved.
- **Fully offline runtime**: MediaPipe WASM/models, HDR map, fonts and Tailwind CSS are all served locally. No CDN request at runtime.
- **Robust gesture recognition**: palm-size-normalized features, consecutive-frame confirmation, hold-time debounce
  and hand-loss hysteresis; hand distance no longer causes false triggers.
- **Fixed camera re-initialization bug**: gesture/state updates no longer restart the USB camera or MediaPipe.
- **Configurable quality**: particle count, render resolution, Bloom intensity, hand detection rate and quality profiles.
- **Kiosk / promo controls**: F = fullscreen on/off (exits to a window and re-enters), H = hide/show debug HUD, 1–4 = quality profiles; title and hardware credit stay visible when HUD is hidden.
- **LAN access with HTTPS** (self-signed certificate + instructions for browser camera permission).
- **RKNN extension boundary** kept in `vision/`; phase 1 does **not** run or claim NPU inference.

---

## 2. Verified device environment

Checked on the actual target before deployment:

| Item | Result |
| --- | --- |
| Board / arch | Seeed reComputer RK3576, `aarch64` |
| Kernel | `6.1.172-vendor-rk35xx` |
| OS | Omarchy 4.6.0 (Arch-based), Hyprland Wayland, 1920×1080 AOC display |
| GPU / driver | Mali-G52 r1 MC3, Panfrost (`panfrost 27800000.gpu`, Mesa 26.3.1) |
| WebGL2 in Chromium | `ANGLE (Mesa, Mali-G52 r1 MC3 (Panfrost), OpenGL ES 3.1)` — hardware accelerated |
| Browser | Chromium `159.0.8154.112` (Wayland) |
| NPU | RK3576 RKNPU device exists, **not used** in phase 1 |
| Node.js | initially absent; `install.sh` installs Node `v22.14.0` into `~/.local/node` |
| USB camera | `Wed Camera` (USB `32e6:9221`), `/dev/video0`, MJPG/YUYV, 640×480@30 fps negotiated, 21 landmarks detected |
| Chromium GPU process render node | `/dev/dri/renderD128` (Rockchip DRM); WebGL actually renders on Panfrost GPU as shown by the renderer string and GPU load counters |

Verify GPU acceleration yourself:

```bash
eglinfo -B | grep -i "OpenGL ES profile renderer"   # Mali-G52 r1 MC3 (Panfrost)
# In the app, the bottom-right HUD panel shows the WebGL2 renderer string from Chromium.
```

---

## 3. Install

Prerequisites: Linux ARM64/x64, Chromium, a USB camera, and network access for the first install only.

```bash
cd /home/seeed/Projects/Gesture_Controlled_ChristmasTreeParticles
./install.sh
```

`install.sh` does the following:

1. Prints OS / GPU / Chromium / camera status.
2. Installs Node.js 22 into `~/.local/node` if no Node ≥ 18 is found.
3. Installs npm dependencies (`npm install` or `npm ci`).
4. Copies MediaPipe Hands WASM/model files from `node_modules/@mediapipe/hands` to `public/mediapipe/hands` (`npm run vendor`).
5. Runs unit tests (`npm test`) and the production build (`npm run build`, including `tsc --noEmit`).
6. Verifies the local offline assets exist in `dist/`.

Manual equivalent:

```bash
export PATH="$HOME/.local/node/bin:$PATH"
npm install
npm run vendor
npm test
npm run build
```

---

## 4. Start

Local kiosk (default):

```bash
./start.sh
```

`start.sh` builds if `dist/index.html` is missing, starts the zero-dependency local server on `127.0.0.1:4173`,
auto-detects the active Wayland session (also from a bare TTY/SSH shell) and launches Chromium in kiosk mode with a
dedicated profile under `.runtime/chrome-profile`.

Kiosk fullscreen is entered through the **Fullscreen API** by `scripts/enter-kiosk-fullscreen.mjs` using the
localhost-only CDP port `KIOSK_DEBUG_PORT` (default **9229**), not via Chromium's `--start-fullscreen` flag.
That is deliberate: with `--start-fullscreen`, `document.fullscreenElement` stays `null`, so the in-app **F** key
could never return to a window. Now **F** really toggles fullscreen: first press exits to a normal Chromium window
(Hyprland tiles it), second press fills the 1920×1080 screen again. To close the kiosk completely, use **Alt+F4**
(or your compositor's close-window shortcut); the launcher then stops the local server too.
`REMOTE_DEBUG=1` reuses port 9222 for `scripts/soak-test.mjs` (the fullscreen helper shares that port).

Common variants:

```bash
HUD=0 ./start.sh                 # clean promo recording: HUD hidden at start, tracking stays active
QUALITY=ultra ./start.sh         # original 3000 particles, full render scale, Bloom 1.35
REBUILD=1 ./start.sh             # rebuild before launch
KIOSK=0 ./start.sh               # windowed app instead of fullscreen
AUTOSTART=0 ./start.sh           # show "Start Magic" welcome screen instead of auto-starting
LAN=1 ./start.sh                 # serve HTTPS on 0.0.0.0 for LAN browsers (does not open a local window)
REMOTE_DEBUG=1 ./start.sh        # open CDP port 9222 for scripts/soak-test.mjs
```

Environment variables: `PORT` (4173), `QUALITY` (`balanced`), `HUD` (`1`), `AUTOSTART` (`1`), `KIOSK` (`1`),
`LAN` (`0`), `HTTPS` (`0`), `OPEN_BROWSER` (auto), `TRACKER` (`mediapipe` or `rknn`), `EXTRA_QUERY`, `PROFILE_DIR`,
`KIOSK_DEBUG_PORT` (`9229`, localhost-only, used for auto-fullscreen).

Chromium flags used for kiosk: `--use-fake-ui-for-media-stream` **only auto-accepts the camera permission prompt**;
it still uses the real USB camera (no fake-camera flags). `--ignore-gpu-blocklist --enable-gpu --enable-zero-copy`
ensure Panfrost WebGL2 hardware acceleration. `--no-proxy-server` keeps everything local.

---

## 5. Controls

| Input | Action |
| --- | --- |
| **Open hand** (all four fingers extended, held ~3 frames) | EXPLODE → rotating nebula |
| **Fist** (all four fingers curled, held ~3 frames; thumbs-up rejected) | TREE → assemble tree + golden star |
| **F** | Fullscreen on/off. In the default kiosk it exits from 1920×1080 fullscreen to a window; press F again to re-enter. |
| **H** | Hide / show the debug HUD. Camera tracking keeps running; title and "Powered by reComputer RK3576" stay visible. Cursor is hidden while HUD is off. |
| **1 / 2 / 3 / 4** | Quality: Performance / Balanced (default) / High / Ultra |
| Mouse drag | Orbit the camera (when HUD is visible; `OrbitControls`) |

Gesture logic is in `utils/gestureClassifier.ts`:

- All landmarks are translated to the wrist and divided by palm size (mean wrist → MCP distances), so features are
  invariant to hand distance and position.
- Each non-thumb finger uses `tip-to-wrist / pip-to-wrist` (open ≈ 1.35–1.45, fist ≈ 0.65–0.76) combined with
  `tip-to-MCP / palmSize`.
- OPEN requires 4/4 extended fingers and open score ≥ 0.62; CLOSED requires 4/4 curled fingers, open score ≤ 0.30
  and no extended thumb (rejects thumbs-up). Pointing/victory return `NONE`.
- `GestureStabilizer` requires **3 consecutive identical raw frames**, enforces a **350 ms minimum hold** between
  state changes, and keeps the last stable state through brief hand loss (5 frames).

### Screen recording shortcuts on this device (Omarchy / Hyprland)

These are the system default keybindings from `/usr/share/omarchy/default/hypr/bindings/utilities.lua`
(no personal overrides in `~/.config/hypr/bindings.lua`):

| Shortcut | Action |
| --- | --- |
| **Alt + Print** | Screen-recording toggle: when idle it opens the Omarchy screen-record menu (no audio / desktop audio / mic / webcam); when recording it **stops and saves**. |
| **Super + Shift + Ctrl + Alt + C** | Screen recording **with no audio** (direct toggle). First press opens the region/screen picker (`slurp`); while recording, press again to stop. |

- Saved file: `/home/seeed/Videos/screenrecording-YYYY-MM-DD_HH-MM-SS.mp4`.
- On this RK3576 `gpu-screen-recorder` is not installed, so Omarchy automatically falls back to **`wf-recorder`**
  (CPU x264 encoding, H.264 MP4, 1920×1080). `wf-recorder 0.6.0` was verified working here with a short 1080p capture.
- Because encoding is on the CPU, recording 1080p60 while the app runs can lower the app's render FPS. For promo
  capture, start clean with `HUD=0 ./start.sh`, record fullscreen via **Super + Shift + Ctrl + Alt + C**, and press the
  same shortcut to stop; check the HUD FPS again afterwards. For the highest-quality hero shots an external HDMI
  capture card/OBS is still preferable, since the board's HDMI output is a clean 1080p signal.
- **Alt+F4** closes the kiosk app completely (the local server stops too); **F** only switches between fullscreen and window.

---

## 6. Quality profiles & URL parameters

| Profile (key) | Particles | Render scale | Bloom intensity | Hand target | Typical use |
| --- | ---: | ---: | ---: | ---: | --- |
| `performance` (1) | 1100 | 0.55 | 0.75 | 11 fps | Cooler / busier scene |
| `balanced` (2, default) | 1500 | 0.62 | 0.85 | 11.5 fps | **Dual-target default for RK3576** |
| `high` (3) | 2200 | 0.80 | 1.15 | 12 fps | Higher visual density |
| `ultra` (4) | 3000 | 1.00 | 1.35 | 12 fps | Original 3000-particle full-resolution look |

Render scale is the internal WebGL drawing-buffer ratio (`dpr`); CSS always fills 1920×1080. Default `balanced`
renders at about 1190×670 and upscales to the panel. Bloom uses a half-resolution Kawase pass (`resolutionScale=0.4`,
`mipmapBlur=false`) because full-resolution mipmap Bloom cost about half the frame budget on Mali-G52.

URL query parameters (can be combined with `EXTRA_QUERY`):

| Parameter | Meaning | Example |
| --- | --- | --- |
| `quality` | `performance`, `balanced`, `high`, `ultra` | `?quality=ultra` |
| `particles` | 400–12000 | `?particles=2000` |
| `res` | 0.4–1.25 render scale | `?res=0.7` |
| `bloom` | 0–3 bloom intensity (0 disables Bloom pass) | `?bloom=0` |
| `bloomradius`, `bloomthreshold` | Fine tuning | `?bloomradius=0.5` |
| `handfps` | 5–30 hand detection target | `?handfps=11.5` |
| `hud` | `1` / `0` initial HUD visibility | `?hud=0` |
| `autostart` | `1` auto-starts kiosk flow, `0` welcome screen | `?autostart=0` |
| `tracker` | `mediapipe` (default) or `rknn` (stub) | `?tracker=rknn` |
| `track`, `hdr` | Diagnostics: `track=0` disables hand inference, `hdr=0` disables HDR environment | `?track=0` |

Example: `EXTRA_QUERY='res=0.7&bloom=1.0' ./start.sh`.

---

## 7. LAN access (HTTPS + camera permission)

Browsers only allow `getUserMedia` in a **secure context**. `http://localhost` is an exception, but
`http://<board-ip>:4173` is **not**; LAN clients must use HTTPS.

```bash
LAN=1 PORT=8443 ./start.sh
```

This generates a self-signed certificate under `.runtime/certs/` with SAN entries
`DNS:localhost`, `DNS:<hostname>`, `IP:127.0.0.1`, `IP:<first LAN IP>` and serves `dist/` over HTTPS on `0.0.0.0:8443`.
The script prints the LAN URL. On the client:

1. Open `https://<board-ip>:8443/?autostart=1&hud=1&quality=balanced`.
2. Accept the browser warning for the self-signed certificate (or trust the certificate / use your own CA via
   `CERT_DIR=/path/to/certs` containing `cert.pem` and `key.pem`).
3. Click **Start Magic** (LAN browsers do not auto-grant the camera), then **Allow** camera access.
4. If the camera still cannot start, check that the URL is `https://`, not `http://`, and that no browser policy blocks camera on that origin.

To expose an HTTPS server without opening a local Chromium window, `LAN=1` already defaults to `OPEN_BROWSER=0`.

---

## 8. Offline verification

- External CDN references were removed from `index.html`, source and runtime assets:
  no Tailwind CDN, no Google Fonts, no esm.sh import map, no jsDelivr MediaPipe, no raw.githack HDR preset.
- `npm run vendor` copies 11 MediaPipe Hands files into `public/mediapipe/hands/` and Vite copies them plus
  `public/env/venice_sunset_1k.hdr` into `dist/`.
- Fonts are bundled from `@fontsource/cinzel` and `@fontsource/playfair-display` into `dist/assets/`.
- Runtime check in Chromium: `performance.getEntriesByType('resource')` contained **zero** non-`127.0.0.1` URLs;
  all MediaPipe, HDR, font and JS/CSS resources were local.
- Offline browser test: Chromium was launched with `--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"`
  (all non-localhost DNS blocked) against the local server. Result: `external: []` (zero external resource
  entries), video `readyState=4` 640×480, local canvases `1190×634` (WebGL) + `480×360` (sensor preview),
  MediaPipe + HDR + fonts loaded and hand tracking running. With the physical hand in front of the USB camera the
  HUD showed **OPEN HAND / FIST / NO HAND** transitions in real time (`benchmarks/offline-check.json`;
  `benchmarks/real-camera-gesture-events.log` records real-camera FIST and OPEN HAND events, and
  `benchmarks/real-camera-offline-fullscreen.log` records the 15 s offline fullscreen stats).

---

## 9. Performance & validation (real measurements)

All numbers below are from this reComputer RK3576 unless explicitly labeled as a simulated-camera test.
Raw samples are in [`benchmarks/`](benchmarks/).

### 9.1 Baseline: unmodified upstream project

- WebGL2 + Mali-G52 Panfrost confirmed in Chromium.
- Real USB camera: `video.readyState=4`, 640×480; MediaPipe assets loaded from jsDelivr.
- `requestAnimationFrame` render rate: **31.8–33.8 FPS** (3000 instanced dodecahedra, 1920×1024, full-res Bloom).
- Hand detections: **≈9.37 /s** (measured by wrapping the 640×480 preview canvas `clearRect` count for 5 s).
- Problems found: runtime depended on Tailwind/Fonts/jsDelivr/HDR CDNs; gesture distance thresholds were absolute
  (false triggers when moving the hand); `useEffect` depended on the inline `onGestureChange` callback, so every
  gesture state update re-ran camera + MediaPipe initialization; only ~9.4 hand detections/s; no quality controls/HUD metrics.

### 9.2 Final default (`balanced`, real USB camera, fullscreen 1920×1080, `start.sh`)

Measured with `scripts/soak-test.mjs` (rAF frame count over 1.5 s per sample + HUD + Linux counters):

<!-- SOAK_RESULTS_START -->
- Run: 2026-12-22 15:52:05 → 16:22:03 CST, **1797.5 s**, **360 samples**, kiosk fullscreen, default `balanced`,
  real USB camera, local assets only. Raw data: `benchmarks/soak-30min.csv`, `benchmarks/soak-30min.summary.json`.
- **Errors / crashes:** 0 / 360 samples; page stayed `visible`; no reload or process exit. 30-minute run completed.
- **Render FPS (browser rAF count over 1.5 s per sample):** avg **31.49**, median **31.6**, p5 **29.4**,
  min **20.5**, max **37.0**.
- **Render FPS shown by HUD (R3F frames / 0.5 s window):** avg **30.97**, median **31**, min **25**, max **40**.
- **Hand detection FPS:** avg **10.1**, median **10.1**, p5 **9.9**, min **9.6**, max **10.8**.
- **Chromium processes CPU:** avg **152.2%** (1 core = 100%; GPU + renderer + utility), max **175.2%**;
  whole-system CPU busy avg **28.0%**, max **53.4%** (8 cores).
- **GPU:** `ANGLE (Mesa, Mali-G52 r1 MC3 (Panfrost), OpenGL ES 3.1)`, load avg **82.1%** (p5 71%, max 95%),
  frequency **900 MHz**, `gpu-thermal` avg **40.0°C**, max **41.6°C**.
- **Memory:** Chromium process tree RSS min **1119 MB** → avg **1129.8 MB** → max **1136 MB**
  (+17 MB over 30 min, no upward leak trend); system used memory avg **2748 MB**, available avg **5181 MB** of 7.7 GB.
- **Real-camera gesture states observed:** `NO HAND` 356 samples, **FIST 3**, **OPEN HAND 1**.
  Confirmed events include FIST `confirm=3/3, 0/4 fingers` at t=231.7 s and OPEN HAND `confirm=3/3, 4/4 fingers`
  at t=1622.4 s (see `benchmarks/real-camera-gesture-events.log`).
- Honest note: the averages meet the dual target (render 31.5 ≥ 30, hand 10.1 ≥ 10), but individual 1.5 s/5 s
  samples dipped to 20.5 FPS render (p5 29.4) and 9.6 FPS hand when the scene/hand workload briefly peaked.
<!-- SOAK_RESULTS_END -->

### 9.3 Gesture pipeline end-to-end with a video-emulated camera (NOT the physical camera)

To exercise the real MediaPipe + classifier + HUD pipeline with known gestures, a 640×480@30 Y4M file alternating
real open-palm and fist photos was fed to Chromium via `--use-fake-device-for-media-stream --use-file-for-fake-video-capture`.
This is a synthetic camera-input validation and is **not** counted as the physical USB-camera acceptance:

<!-- FAKE_E2E_START -->
- Final build (`balanced`, 1500 particles, 0.62 scale, hand target 11.5 fps), Chromium window 1280×800,
  640×480@30 Y4M sequence: open 3 s → fist 3 s → open 2 s → fist 2 s → open 3 s → fist 3 s.
- After warm-up (t=3…16 s): **render 29–41 FPS** (most samples 30–41), **hand 9.8–10.6 FPS**,
  inference **46–60 ms**. First sample includes model initialization (3298 ms), not steady state.
- Gesture sequence in the log: `OPEN HAND → FIST → OPEN HAND → FIST → OPEN HAND → FIST → OPEN HAND → FIST`
  with `CONFIRM 3/3` and `4/4 FINGERS` for open hand vs `0/4 FINGERS` for fist. Full log:
  `benchmarks/fake-camera-e2e.log`.
- Real USB camera offline fullscreen run (15 s, DNS blocked for all non-localhost hosts): **28–34 FPS render**,
  **9.9–10.4 FPS hand**, inference 58–64 ms, 0 external resource entries, video 640×480 readyState 4
  (`benchmarks/real-camera-offline-fullscreen.log`, `benchmarks/offline-check.json`).
<!-- FAKE_E2E_END -->

### 9.4 Classifier unit tests

`npm test`: 14 tests pass. Besides synthetic fixtures from MediaPipe test data (open/fist/pointing/victory/thumbs-up,
scale/translation invariance, 3-frame confirmation, 350 ms debounce, hand-loss hysteresis), real MediaPipe outputs
from actual hand photos classify as expected: open palm → OPEN (4 extended fingers), two fist photos → CLOSED (0 extended).

### 9.5 NPU statement

All hand inference in these results is **MediaPipe Hands (lite) on CPU**. `rknn` is only an interface stub; no NPU
inference time is included or claimed.

---

## 10. What changed vs. upstream

| Area | Upstream | This deployment |
| --- | --- | --- |
| Camera effect | `useEffect([active, onGestureChange])`; inline callback recreates camera on every gesture update | Latest callbacks kept in refs; effect depends only on activation/capture settings; stable `useCallback` in `App`; camera + MediaPipe initialize once |
| Gesture | Average absolute wrist→tip distance; thresholds 0.25/0.35 | Palm-size normalization, tip/PIP extension ratios, tip-MCP reach, thumb-out rejection, 3-frame confirmation, 350 ms debounce, lost-frame hysteresis |
| Scene | 3000 instanced dodecahedra; per-frame `Object3D` rotation/scale/matrix for every instance; full-res mipmap Bloom | Same instanced dodecahedra + HDR + Bloom; direct `Float32Array` matrix writes, 16 shared rotations per frame, frame-rate-independent exponential morph, half-resolution Kawase Bloom, configurable count/resolution/Bloom, memoized Canvas tree |
| CSS | CDN Tailwind, gradient text with `drop-shadow` filter, no HUD | Locally compiled Tailwind, text-shadow only, no `backdrop-filter` blur over live WebGL |
| Assets | Tailwind/Google Fonts/esm.sh/jsDelivr/raw.githack | All local: bundled fonts + Tailwind, `public/mediapipe/hands/`, `public/env/venice_sunset_1k.hdr` |
| UI | Minimal HUD; only gesture lights | Camera + 21 landmarks, current gesture (NO HAND/OPEN HAND/FIST), render FPS, hand FPS, inference ms, confirm progress, quality, GPU renderer, tracker backend, fullscreen/HUD hotkeys, `Powered by reComputer RK3576` |
| Backend | Direct `@mediapipe/hands` usage in component | `HandTracker` interface (`vision/HandTracker.ts`), `MediaPipeHandTracker`, `RknnHandTracker` stub, `createHandTracker` factory |
| Deployment | Dev server + CDN | `install.sh`, `start.sh` kiosk, zero-dependency HTTP/HTTPS server, LAN cert helper, unit tests, soak benchmark script, README/notices |

### RKNN extension point

`vision/HandTracker.ts` defines the stable contract (`initialize`, `detect(video, timestamp)`, `close`).
`vision/RknnHandTracker.ts` is an intentional stub: selecting `?tracker=rknn` shows an explicit not-implemented
camera error and never pretends to run on the NPU. To add RKNN later, implement the same interface (e.g. native
helper/WebSocket bridge using RKNN Runtime for palm detection + landmark models) and return it from
`vision/createHandTracker.ts`; `HandController.tsx` and the UI do not need to change.

---

## 11. Project layout

```
App.tsx / index.tsx / index.css / config.ts / types.ts
components/
  SceneCanvas.tsx        memoized R3F canvas + Bloom + OrbitControls
  MagicScene.tsx         instanced particles, morph, star, local HDR env
  HandController.tsx     camera, MediaPipe loop, preview/skeleton, stats, stabilizer
  RenderStatsProbe.tsx   counts real R3F loop frames
  WelcomeScreen.tsx      English welcome screen + attribution
utils/
  geometry.ts            original tree/nebula/color generators
  gestureClassifier.ts   palm-normalized classifier + GestureStabilizer
vision/
  HandTracker.ts         backend interface
  MediaPipeHandTracker.ts
  RknnHandTracker.ts     stub (no NPU inference)
  createHandTracker.ts
public/
  env/venice_sunset_1k.hdr
  mediapipe/hands/*      generated from node_modules by npm run vendor
scripts/
  vendor-assets.mjs, serve.mjs, gen-cert.sh, soak-test.mjs
tests/
  gestureClassifier.test.ts, config.test.ts, fixtures/
install.sh, start.sh, README.md, THIRD_PARTY_NOTICES.md
benchmarks/              raw soak CSV + JSON summary
```

---

## 12. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Node.js not found` | Run `./install.sh`; Node is installed under `~/.local/node`. |
| Camera card shows `Camera permission denied` | Local kiosk: start via `./start.sh` (adds `--use-fake-ui-for-media-stream`). Normal browser: allow camera for the origin. LAN: must use `https://`. |
| `No USB camera found` / busy | `v4l2-ctl --list-devices`; close other apps using `/dev/video0`; replug the camera. |
| `getUserMedia is unavailable` | You opened `http://<lan-ip>`; use `LAN=1 ./start.sh` and the `https://` URL. |
| Hand not detected / unstable | Good lighting, whole hand in frame, palm facing camera, hold gesture for ~0.3 s. Partial gestures (one/two fingers, thumbs-up) intentionally do nothing. |
| Low FPS | Use default `QUALITY=balanced`, press `1` for Performance, lower `EXTRA_QUERY='res=0.55&particles=1200&handfps=11'`. Check the HUD GPU line says Panfrost, not llvmpipe/SwiftShader. |
| `dist/index.html not found` | `npm run build` or `REBUILD=1 ./start.sh`. |
| MediaPipe 404 / no detection after file move | `npm run vendor` and rebuild; verify `dist/mediapipe/hands/hands.binarypb` etc. |
| Chromium opens but shows software rendering | Ensure `--ignore-gpu-blocklist --enable-gpu`; check `eglinfo -B`; run under the active Wayland session (`./start.sh` auto-detects `/run/user/<uid>/wayland-*`). |
| Port 4173 already in use | `PORT=4180 ./start.sh` (or stop the old server). |
| LAN browser refuses camera despite accepting cert | Open the `https://` URL directly, trust/accept the certificate, reload, click Start Magic, allow camera. Some browsers require the cert to be trusted for `getUserMedia`. |
| `tracker=rknn` | Expected error: RKNN backend is a stub in phase 1. Use default `mediapipe` (CPU). |
| Kiosk window not fullscreen | Press `F` to enter fullscreen; press `F` again to exit to a window. Auto-fullscreen uses localhost CDP port 9229 (`KIOSK_DEBUG_PORT`); if that port is busy, the app opens windowed and F still works. `KIOSK=1` is default. |
| How to exit fullscreen / close kiosk | `F` exits fullscreen to a window; `Alt+F4` closes the app and stops the local server. |
| Screen recording | `Alt+Print` (menu / stop toggle) or `Super+Shift+Ctrl+Alt+C` (no-audio direct toggle); files go to `~/Videos/`. On this board it uses CPU `wf-recorder`, so expect some FPS drop while recording. |

---

## 13. License & attribution

- **Upstream repository has no LICENSE file** (GitHub API `license: null`, audited 2026-12-22). Default copyright
  applies; there is **no explicit permission to modify/redistribute**. This work keeps the attribution
  *Original concept by Allen Bei* and was prepared for local deployment on the user's device. **Obtain the upstream
  author's written permission before public redistribution or commercial promo use.**
- MediaPipe Hands runtime/models: Apache-2.0 (Google LLC). HDR: Poly Haven "Venice Sunset" by Greg Zaal, CC0.
  Cinzel and Playfair Display: SIL OFL-1.1 (via `@fontsource`). Other dependencies: MIT/Apache-2.0/BSD/ISC/Zlib.
- Full audited list and attribution: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## 14. Known limitations

- Phase 1 runs MediaPipe Hands Lite on CPU only; RKNN/NPU is a stub interface, not an implementation.
- Default `balanced` trades particle count/render scale for the dual FPS target; use `QUALITY=ultra` for the
  original 3000-particle full-resolution look when maximum visual density matters more than frame rate.
- Single-hand tracking (`maxNumHands: 1`), no gesture recognition beyond open palm vs fist.
- Self-signed LAN certificate triggers a browser warning; trust it or use your own CA for production.
- 30-minute stability and exact FPS/CPU/GPU numbers depend on camera scene, lighting and background load; see the
  recorded CSV/summary in `benchmarks/`.
