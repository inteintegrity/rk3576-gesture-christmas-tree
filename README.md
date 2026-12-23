# Gesture-Controlled Christmas Tree Particles · reComputer RK3576

An offline, real-time hand-gesture controlled 3D Christmas tree built with **React + TypeScript + Three.js /
React Three Fiber**, with hand detection accelerated on the **RK3576 NPU (RKNN / RKNPU2)**, reproduced and optimized
on **Seeed reComputer RK3576** for a Christmas promo video. The UI is English-only and includes **MERRY CHRISTMAS**
and **Powered by reComputer RK3576**.

---

## Built with Omarchy's native AI agent

This reComputer RK3576 deployment and optimization was completed through **vibe coding** with the
**native AI agent built into Omarchy**, running directly on the board (Hyprland/Wayland). The agent
iterated on the React/Three.js scene, the hand-tracking pipeline, the RKNN NPU service (palm
detection + 21-point landmarks), offline asset vendoring, the kiosk launcher and the RK3576
performance tuning, then verified the final build on device.

## Demo

On-device screen recording (7.8 MB, MP4):
[screenrecording-2026-12-22_16-40-23.mp4](docs/screenrecording-2026-12-22_16-40-23.mp4)

## 1. Features

- **Open hand** → particles explode into a rotating golden nebula.
- **Fist** → particles converge into the Christmas tree and light the golden top star.
- **Live camera view** with all **21 hand landmarks + skeleton**, current gesture, **render FPS** and **hand detection FPS**.
- Original **instanced gold dodecahedron particles**, **HDR environment reflections**, **Bloom** and **smooth morphing** preserved.
- **RKNN NPU hand tracking (default)**: a native service owns the USB camera via V4L2, runs palm detection on NPU core 0 and 21-point landmarks on NPU core 1 (`RKNNLite` / RKNPU2 2.5.0), and feeds the browser tiny `/state` JSON + MJPEG preview. No per-frame frame upload from Chromium.
- **Fully offline runtime**: RKNN models, MediaPipe fallback assets, HDR map, fonts and Tailwind CSS are all served locally. No CDN request at runtime.
- **Robust gesture recognition**: palm-size-normalized features, consecutive-frame confirmation, hold-time debounce
  and hand-loss hysteresis; hand distance no longer causes false triggers.
- **Fixed camera re-initialization bug**: gesture/state updates no longer restart the USB camera or MediaPipe.
- **Configurable quality**: particle count, render resolution, Bloom intensity, hand detection rate and quality profiles.
- **Kiosk / promo controls**: F = fullscreen on/off (exits to a window and re-enters), H = hide/show debug HUD, 1–4 = quality profiles; title and hardware credit stay visible when HUD is hidden.
- **LAN access with HTTPS** (self-signed certificate + instructions for browser camera permission).
- **CPU fallback**: `TRACKER=mediapipe ./start.sh` (or `?tracker=mediapipe`) restores the original MediaPipe Hands Lite WASM pipeline for comparison.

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
| NPU | RK3576 built-in RKNPU, RKNPU2 runtime `librknnrt 2.5.0` (driver 0.9.8), 950 MHz; **used for both hand models** (palm on core0, landmark on core1) |
| NPU models | FP16 RKNN: `rknn/models/palm_detection_full.rknn` (3.3 MB) + `hand_landmark_lite.rknn` (5.7 MB) |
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

**RKNN runtime prerequisites (already present on this board):** `rknn/lib/librknnrt.so` (RKNPU2 2.5.0),
the converted models in `rknn/models/`, and a Python 3.12 runtime with `rknn-toolkit-lite2`, OpenCV and NumPy.
`rknn/run-service.sh` looks for `rknn/runtime/venv/bin/python` first, then reuses
`../rk3576-yolo-pose/runtime/venv/bin/python` (the existing RK3576 NPU runtime on this device). Set
`RKNN_PYTHON=/path/to/python` to override. The conversion environment lives in `rknn/toolkit-venv` (not needed at runtime).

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

`start.sh` builds if `dist/index.html` is missing, starts the native **RKNN NPU hand service** on
`127.0.0.1:8765` (which owns `/dev/video0` via V4L2), starts the zero-dependency static server on `127.0.0.1:4173`
(proxy `/rknn/*` → `8765`), auto-detects the active Wayland session (also from a bare TTY/SSH shell) and launches
Chromium in kiosk mode with a dedicated profile under `.runtime/chrome-profile`. The page does not call
`getUserMedia` in RKNN mode; it displays the MJPEG preview and polls `/rknn/state` for the 21 landmarks.

Default backend is **RKNN NPU** (`TRACKER=rknn`). To compare with the original MediaPipe WASM/CPU pipeline:

```bash
TRACKER=mediapipe ./start.sh
```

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
TRACKER=mediapipe ./start.sh     # original MediaPipe Hands WASM/CPU fallback (browser camera)
```

Environment variables: `PORT` (4173), `QUALITY` (`balanced`), `HUD` (`1`), `AUTOSTART` (`1`), `KIOSK` (`1`),
`LAN` (`0`), `HTTPS` (`0`), `OPEN_BROWSER` (auto), `TRACKER` (`rknn` default, or `mediapipe`), `RKNN_PORT` (`8765`),
`RKNN_CAMERA` (`0`, or `/dev/video0`), `EXTRA_QUERY`, `PROFILE_DIR`,
`KIOSK_DEBUG_PORT` (`9229`, localhost-only, used for auto-fullscreen).

Chromium flags: `--ignore-gpu-blocklist --enable-gpu --enable-zero-copy` ensure Panfrost WebGL2 hardware
acceleration; `--no-proxy-server` keeps everything local. `--use-fake-ui-for-media-stream` is only needed for the
MediaPipe fallback (auto-accepts the camera permission prompt for the real USB camera); RKNN mode uses the native
camera service, not `getUserMedia`. Native service log: `.runtime/rknn.log`; Chromium log: `.runtime/chromium.log`.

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

| Profile (key) | Particles | Render scale | Bloom intensity | Hand target (MediaPipe CPU fallback) | Typical use |
| --- | ---: | ---: | ---: | ---: | --- |
| `performance` (1) | 1100 | 0.55 | 0.75 | 11 fps | Cooler / busier scene |
| `balanced` (2, default) | 1500 | 0.62 | 0.85 | 11.5 fps | **Default for RK3576; RKNN native runs at camera/NPU rate (~25–30 fps)** |
| `high` (3) | 2200 | 0.80 | 1.15 | 12 fps | Higher visual density |
| `ultra` (4) | 3000 | 1.00 | 1.35 | 12 fps | Original 3000-particle full-resolution look |

Profiles control the **3D scene** only. In RKNN native mode the camera/NPU service runs continuously at its own
rate (640×480, ~25–30 hand detections/s); `handfps` applies to the MediaPipe fallback loop.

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
| `handfps` | 5–30 hand detection target (MediaPipe CPU fallback; ignored by RKNN native service) | `?handfps=11.5` |
| `hud` | `1` / `0` initial HUD visibility | `?hud=0` |
| `autostart` | `1` auto-starts kiosk flow, `0` welcome screen | `?autostart=0` |
| `tracker` | `rknn` (default, native NPU) or `mediapipe` (CPU fallback) | `?tracker=mediapipe` |
| `track`, `hdr` | Diagnostics: `track=0` disables hand inference, `hdr=0` disables HDR environment | `?track=0` |

Example: `EXTRA_QUERY='res=0.7&bloom=1.0' ./start.sh`.

---

## 7. LAN access (HTTPS + camera permission)

```bash
LAN=1 PORT=8443 ./start.sh
```

This generates a self-signed certificate under `.runtime/certs/` with SAN entries
`DNS:localhost`, `DNS:<hostname>`, `IP:127.0.0.1`, `IP:<first LAN IP>` and serves `dist/` + the `/rknn/*` proxy
over HTTPS on `0.0.0.0:8443`. The script prints the LAN URL. On the client:

1. Open `https://<board-ip>:8443/?autostart=1&hud=1&quality=balanced`.
2. Accept the browser warning for the self-signed certificate (or trust the certificate / use your own CA via
   `CERT_DIR=/path/to/certs` containing `cert.pem` and `key.pem`).
3. With the default **RKNN native backend**, the USB camera is opened on the **board**; the LAN browser does not
   need camera permission — it just shows the MJPEG preview + landmarks from the board service.
4. If using the `TRACKER=mediapipe` fallback, the browser captures its own camera: browsers require a **secure
   context** (`https://`, not `http://<board-ip>`), click **Start Magic**, then **Allow** camera access. If the
   camera still cannot start, verify the URL is `https://` and no browser policy blocks camera on that origin.

To expose an HTTPS server without opening a local Chromium window, `LAN=1` already defaults to `OPEN_BROWSER=0`.

---

## 8. Offline verification

- External CDN references were removed from `index.html`, source and runtime assets:
  no Tailwind CDN, no Google Fonts, no esm.sh import map, no jsDelivr MediaPipe, no raw.githack HDR preset.
- RKNN models are local (`rknn/models/*.rknn`), the RKNN runtime is local (`rknn/lib/librknnrt.so`), and the native
  service listens on `127.0.0.1:8765` only.
- `npm run vendor` copies 11 MediaPipe Hands files (for the CPU fallback) into `public/mediapipe/hands/` and Vite
  copies them plus `public/env/venice_sunset_1k.hdr` into `dist/`.
- Fonts are bundled from `@fontsource/cinzel` and `@fontsource/playfair-display` into `dist/assets/`.
- Runtime check in Chromium: `performance.getEntriesByType('resource')` contained **zero** non-`127.0.0.1` URLs;
  all JS/CSS/fonts/HDR/MediaPipe resources were local, and the only RKNN traffic is same-origin `/rknn/*` proxied
  to `127.0.0.1:8765`.
- Offline browser test: Chromium was launched with `--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"`
  (all non-localhost DNS blocked) against the local server. Result: `external: []` (zero external resource
  entries), video `readyState=4` 640×480, local canvases `1190×634` (WebGL) + `480×360` (sensor preview),
  MediaPipe + HDR + fonts loaded and hand tracking running. With the physical hand in front of the USB camera the
  HUD showed **OPEN HAND / FIST / NO HAND** transitions in real time (`benchmarks/offline-check.json`;
  `benchmarks/real-camera-gesture-events.log` records real-camera FIST and OPEN HAND events, and
  `benchmarks/real-camera-offline-fullscreen.log` records the 15 s offline fullscreen stats).

---

## 9. Performance & validation (real measurements)

All numbers below are from this reComputer RK3576 unless explicitly labeled otherwise. Raw samples are in
[`benchmarks/`](benchmarks/).

### 9.1 Baseline: unmodified upstream project

- WebGL2 + Mali-G52 Panfrost confirmed in Chromium.
- Real USB camera: `video.readyState=4`, 640×480; MediaPipe assets loaded from jsDelivr.
- `requestAnimationFrame` render rate: **31.8–33.8 FPS** (3000 instanced dodecahedra, 1920×1024, full-res Bloom).
- Hand detections: **≈9.37 /s** (wrapping the 640×480 preview canvas `clearRect` count over 5 s).
- Problems found: runtime depended on Tailwind/Fonts/jsDelivr/HDR CDNs; absolute gesture distance thresholds
  (false triggers when moving the hand); `useEffect` depended on the inline `onGestureChange` callback so every
  gesture state update re-ran camera + MediaPipe initialization; no quality controls/HUD metrics.

### 9.2 Final default: RKNN NPU + native camera (`balanced`, `./start.sh`)

Architecture: native service owns `/dev/video0` (V4L2 MJPG 640×480@30), runs palm detection on NPU core 0 and
21-point landmarks on NPU core 1 via `RKNNLite` (RKNPU2 2.5.0), exposes `/state` JSON + MJPEG preview; Chromium only
renders the 3D scene, polls `/state` and overlays the skeleton. No browser frame capture / RGBA upload.

5-minute soak (per user request) with `scripts/soak-test.mjs` + `/rknn/health` sampler:
`benchmarks/rknn-soak-5min.csv`, `.summary.json`, `benchmarks/rknn-service-soak.log`.

- Run: **296.7 s, 60 samples, 0 errors / 0 crashes**, kiosk fullscreen 1920×1080, real USB camera.
- **Render FPS (rAF count over 1.5 s per sample):** avg **31.2**, median **30.8**, p5 **29.5**, min **28.2**,
  max **34.3**. HUD R3F FPS: avg **30.7**, median **30**, min 23, max 34.
  (A separate short live-interaction observation, `benchmarks/rknn-native-real-camera.log`, showed 48–61 FPS in
  most samples and 34 FPS in the first warm-up sample; the 5-minute numbers above are the conservative result.)
- **Hand detection FPS (NPU service):** avg **28.8**, median **29.7**, p5 **20.0**, min **19.9**, max **30.3**.
  Service `/health`: median **29.7 FPS**, camera capture median **29.8 FPS**; camera frames increased
  2400 → 11159 in ~303 s (~28.9 fps), **0 read errors**.
- **Gesture states observed (real camera):** `NO HAND` 55 samples, **OPEN HAND 4**, **FIST 1**.
- **CPU:** Chromium process tree avg **160.3%** (1 core = 100%), max 192.7%; whole-system busy avg **43.1%**,
  max 72.6% (8 cores; includes the native RKNN service + preview encoder). RKNN service alone ≈ 58% of one core.
- **GPU:** `ANGLE (Mesa, Mali-G52 r1 MC3 (Panfrost), OpenGL ES 3.1)`, load avg **95.3%** (p5 93%, max 98%),
  900 MHz, `gpu-thermal` avg **41.9°C**, max **43.5°C**.
- **Memory:** Chromium RSS min **982 MB** → avg **993 MB** → max **997 MB** (stable, +15 MB over 5 min);
  system used avg **3609 MB**, available avg **4320 MB** of 7.7 GB.
- **FP16 RKNN model inference (NPU):** palm ≈ **15–23 ms**, landmark ≈ **9–11 ms**, total ≈ **21–43 ms** per
  decoded hand (`/state` `infer_ms`, HUD `INFER`); CLI pipeline avg 30–35 ms on test images.

Important: the GPU is still the bottleneck for 3D rendering (95% load at ~31 FPS in the soak); freeing the browser
main thread with the NPU lifted hand detection from ~10 FPS to ~29 FPS and Chrome RSS from ~1.1 GB to ~1.0 GB.
The 3D scene itself (instanced particles + Bloom at 0.62 render scale) remains GPU-limited; `performance` profile
(0.55 scale, 1100 particles) can be selected with `QUALITY=performance` for more GPU headroom.

### 9.3 RKNN accuracy validation

- **Rotated real-photo test (12 images):** open palm (`Left-palm.jpg`, Wikimedia CC BY-SA 4.0) and closed fist
  (`Closed fist.jpg`, CC BY-SA 4.0) rotated by 0°, ±30°, ±60°, 90°. RKNN detected **12/12** hands;
  `utils/gestureClassifier.ts` classification matched MediaPipe JS on all 12 (open → OPEN, fist → CLOSED);
  mean landmark position error **0.006–0.013** of frame size (max 0.042).
- **Real USB camera live observation** (`benchmarks/rknn-native-real-camera.log`, 15 s, 640×480 preview, native
  NPU): gesture states `OPEN HAND → FIST → OPEN HAND → NO HAND → OPEN HAND → FIST → OPEN HAND → NO HAND`;
  render **34–61 FPS** (mostly 48–61), hand **21.8–30.0 FPS**, NPU infer **21–43 ms**.
- **Why earlier RKNN versions felt worse:** the first bridge version downscaled to 320×240, used palm threshold
  0.60 and had no cross-frame tracking; it also uploaded frames from the browser (~86–100 ms round-trip, hand
  ~10–13 FPS). Fixed by 640×480 native V4L2 capture, palm threshold 0.50, previous-ROI tracking fallback (0.45 s),
  and native camera ownership.

### 9.4 MediaPipe Hands Lite WASM/CPU fallback (`TRACKER=mediapipe`)

Kept for comparison: 30-minute soak, 1797.5 s, 360 samples, 0 errors; render rAF avg **31.49**, median 31.6,
p5 29.4, min 20.5, max 37.0; hand detection avg **10.1** (min 9.6, max 10.8); Chromium CPU avg 152.2%;
GPU load avg 82.1%; GPU temp avg 40.0°C; Chromium RSS 1119→1136 MB; system used memory avg 2748 MB.
Raw data: `benchmarks/soak-30min.csv`, `.summary.json`, `benchmarks/real-camera-gesture-events.log`.
Earlier offline test: zero external resource entries, MediaPipe/HDR/fonts local (`benchmarks/offline-check.json`).

### 9.5 Classifier unit tests

`npm test`: **15 tests pass**. Covers palm-size normalization, real MediaPipe outputs from hand photos
(open → OPEN, two fists → CLOSED), partial gestures rejected, scale/translation invariance, 3-frame confirmation,
350 ms debounce, hand-loss hysteresis, config/RKNN defaults.

### 9.6 NPU statement

Final default results use **RKNN/RKNPU2 on the RK3576 NPU** for both palm detection (core0) and hand landmarks
(core1); only camera capture, HTTP/MJPEG and NumPy/OpenCV pre/post-processing are on CPU. The original MediaPipe
WASM/CPU path is only the `TRACKER=mediapipe` fallback. No CPU/GPU hand-model result is labeled as NPU.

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
| Hand backend | Direct `@mediapipe/hands` (WASM/CPU) in the browser component | **Default: native RKNN NPU service** (`rknn/hand_service.py`) owning V4L2 camera, palm model on NPU core0 + landmark model on NPU core1, ROI tracking fallback; browser receives `/state` JSON + MJPEG preview. MediaPipe Hands WASM/CPU kept as `TRACKER=mediapipe` fallback (`vision/HandTracker.ts`, `MediaPipeHandTracker.ts`) |
| Deployment | Dev server + CDN | `install.sh`, `start.sh` kiosk, zero-dependency HTTP/HTTPS server with `/rknn` proxy, LAN cert helper, native RKNN service, unit tests, soak benchmark script, README/notices |

### RKNN NPU implementation

- Models: MediaPipe Hands `palm_detection_full` + `hand_landmark_lite`, converted to FP16 RKNN with RKNN Toolkit2
  2.5.0 (`rknn/convert_models.py`, ONNX sources because Toolkit2 aarch64 has no `load_tflite`).
- Runtime: `rknn/hand_pipeline.py` (`RKNNLite`, NPU core0 palm / core1 landmarks) + `rknn/hand_service.py`
  (V4L2 camera thread, preview encoder thread, HTTP `/health` `/state` `/stream.mjpg` `/infer`).
- Frontend: `components/HandController.tsx` native-camera effect polls `/rknn/state` and overlays 21 landmarks on
  the MJPEG `<img>`; it never calls `getUserMedia` in RKNN mode.
- Fallback: `TRACKER=mediapipe ./start.sh` uses `vision/MediaPipeHandTracker.ts` + browser camera as before.
- `vision/RknnHandTracker.ts` remains as a legacy HTTP-frame bridge client (`POST /rknn/infer`) for debugging /
  `--no-camera` service mode; it is not used by the native-camera effect.

---

## 11. Project layout

```
App.tsx / index.tsx / index.css / config.ts / types.ts
components/
  SceneCanvas.tsx        memoized R3F canvas + Bloom + OrbitControls
  MagicScene.tsx         instanced particles, morph, star, local HDR env
  HandController.tsx     native RKNN poll/MJPEG + MediaPipe fallback, 21-point skeleton overlay
  RenderStatsProbe.tsx   counts real R3F loop frames
  WelcomeScreen.tsx      English welcome screen + attribution
utils/
  geometry.ts            original tree/nebula/color generators
  gestureClassifier.ts   palm-normalized classifier + GestureStabilizer
vision/
  HandTracker.ts         fallback backend interface
  MediaPipeHandTracker.ts  MediaPipe Hands WASM/CPU fallback
  RknnHandTracker.ts     legacy HTTP frame-bridge client (debug / --no-camera)
  createHandTracker.ts
rknn/
  hand_service.py        V4L2 camera + NPU loop + MJPEG/state/health HTTP service
  hand_pipeline.py       RKNNLite palm (core0) + landmark (core1), NMS/ROI/tracking, pre/post
  models/*.rknn          converted FP16 RKNN models
  models_src/            ONNX sources + original TFLite models
  convert_models.py      ONNX -> RKNN conversion script
  run-service.sh         runtime launcher (RKNN_PYTHON override)
  lib/librknnrt.so       RKNPU2 2.5.0 runtime
  README.md              RKNN architecture, conversion, validation details
public/
  env/venice_sunset_1k.hdr
  mediapipe/hands/*      generated from node_modules by npm run vendor (CPU fallback)
scripts/
  vendor-assets.mjs, serve.mjs, gen-cert.sh, enter-kiosk-fullscreen.mjs, soak-test.mjs
tests/
  gestureClassifier.test.ts, config.test.ts, fixtures/
install.sh, start.sh, README.md, THIRD_PARTY_NOTICES.md
benchmarks/              raw soak CSV + JSON summary + real-camera logs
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
| Low FPS | Use default `QUALITY=balanced`, press `1` for Performance, or lower `EXTRA_QUERY='res=0.55&particles=1200&bloom=0.7'`; in RKNN mode hand speed is independent of `handfps`. Check the HUD GPU line says Panfrost, not llvmpipe/SwiftShader. |
| `dist/index.html not found` | `npm run build` or `REBUILD=1 ./start.sh`. |
| MediaPipe 404 / no detection after file move | `npm run vendor` and rebuild; verify `dist/mediapipe/hands/hands.binarypb` etc. |
| Chromium opens but shows software rendering | Ensure `--ignore-gpu-blocklist --enable-gpu`; check `eglinfo -B`; run under the active Wayland session (`./start.sh` auto-detects `/run/user/<uid>/wayland-*`). |
| Port 4173 already in use | `PORT=4180 ./start.sh` (or stop the old server). |
| LAN browser refuses camera despite accepting cert | Open the `https://` URL directly, trust/accept the certificate, reload, click Start Magic, allow camera. Some browsers require the cert to be trusted for `getUserMedia`. |
| RKNN service fails / `cannot open USB camera` | The native service needs exclusive access to `/dev/video0`. Close other apps using the camera (`sudo fuser -v /dev/video0` or stop another running app instance). Check `.runtime/rknn.log`; ensure `rknn/run-service.sh` finds a Python runtime with `rknnlite2` (`RKNN_PYTHON=...`). |
| Want MediaPipe CPU instead of NPU | Run `TRACKER=mediapipe ./start.sh` (browser getUserMedia + WASM/CPU); the HUD will show `MediaPipe Hands Lite · CPU`. |
| RKNN models need rebuilding | `rknn/toolkit-venv/bin/python rknn/convert_models.py` (RKNN Toolkit2 2.5.0 aarch64 env, target rk3576, FP16); output goes to `rknn/models/`. |
| Kiosk window not fullscreen | Press `F` to enter fullscreen; press `F` again to exit to a window. Auto-fullscreen uses localhost CDP port 9229 (`KIOSK_DEBUG_PORT`); if that port is busy, the app opens windowed and F still works. `KIOSK=1` is default. |
| How to exit fullscreen / close kiosk | `F` exits fullscreen to a window; `Alt+F4` closes the app and stops the local server. |
| Screen recording | `Alt+Print` (menu / stop toggle) or `Super+Shift+Ctrl+Alt+C` (no-audio direct toggle); files go to `~/Videos/`. On this board it uses CPU `wf-recorder`, so expect some FPS drop while recording. |

---

## 13. License & attribution

- Original contributions by inteintegrity are licensed under the **MIT + NO CLAUDE License (MITNC-1.0)**; see [LICENSE](LICENSE). The license excludes Anthropic, PBC and the other Excluded Parties defined in Section 2. It is a source-available license, not the standard MIT license or a non-commercial license.
- This grant covers only contributions for which inteintegrity holds the necessary rights. It does not relicense Allen Bei's upstream code, third-party dependencies, models, fonts, HDR assets, or the Rockchip runtime; their existing terms and the upstream permission limitations below remain applicable. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Upstream repository has no LICENSE file** (GitHub API `license: null`, audited 2026-12-22). Default copyright
  applies; there is **no explicit permission to modify/redistribute**. This work keeps the attribution
  *Original concept by Allen Bei* and was prepared for local deployment on the user's device. **Obtain the upstream
  author's written permission before public redistribution or commercial promo use.**
- MediaPipe Hands runtime/models: Apache-2.0 (Google LLC). RKNN models derive from MediaPipe Hands via
  PINTO0309/hand-gesture-recognition-using-onnx (Apache-2.0). Rockchip RKNN runtime/toolkit (`librknnrt.so`,
  `rknn-toolkit-lite2`, `rknn-toolkit2`) use the **RKNN SDK License** (custom Rockchip license, GitHub
  `NOASSERTION`), not an OSI open-source license. HDR: Poly Haven "Venice Sunset" by Greg Zaal, CC0.
  Cinzel and Playfair Display: SIL OFL-1.1 (via `@fontsource`). Other dependencies: MIT/Apache-2.0/BSD/ISC/Zlib.
- Full audited list and attribution: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), plus
  [`rknn/README.md`](rknn/README.md) for model conversion details.

## 14. Known limitations

- Default backend is RKNN NPU (FP16 models, palm core0 + landmark core1). Only pre/post-processing, V4L2 capture and
  MJPEG preview encoding run on CPU. MediaPipe Hands WASM/CPU remains as a comparison fallback.
- RKNN conversion uses ONNX sources (PINTO0309 pipeline) because RKNN Toolkit2 aarch64 cannot load TFLite directly.
  Static accuracy was validated against MediaPipe on 12 rotated photos, but extreme lighting/occlusion still
  degrades both backends.
- Native camera mode owns `/dev/video0` exclusively; do not run another camera app at the same time.
- Default `balanced` trades particle count/render scale for frame rate; use `QUALITY=ultra` for the original
  3000-particle full-resolution look when maximum visual density matters more than FPS.
- Single-hand tracking, no gesture recognition beyond open palm vs fist.
- Self-signed LAN certificate triggers a browser warning; trust it or use your own CA for production.
- FPS/CPU/GPU figures depend on scene, lighting and background load; the final 5-minute soak (per user request) is
  recorded in `benchmarks/rknn-soak-5min.*` and service stats in `benchmarks/rknn-service-soak.log`.
