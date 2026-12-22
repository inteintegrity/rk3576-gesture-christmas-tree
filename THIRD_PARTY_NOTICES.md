# Third-Party Notices & License Audit

Audit date: 2026-12-22 (Asia/Shanghai). This file records what was checked and the attribution that must be kept.

## 1. Upstream repository

| Item | Value |
| --- | --- |
| Repository | <https://github.com/AllenBei/Gesture_Controlled_ChristmasTreeParticles> |
| Author | Allen Bei (`AllenBei`) |
| Audited commit | `750d2347be5ac9ad35c4e056500f7675df45f6ef` |
| License file in repository | **None** |
| GitHub API `license` field | `null` |
| README license section | None |

**Conclusion:** the upstream repository has no explicit license. Under default copyright rules, the author
retains all rights; there is **no explicit permission to modify and redistribute** the original code.
This project keeps the original author's attribution and was modified for local deployment/testing on the
user's reComputer RK3576. **Before public redistribution, publishing the source, or using it in a commercial
promo video, obtain written permission from the upstream author and clarify the license.** Do not assume
this derivative can be relicensed under a new license.

Attribution shown in the UI and README: *Original concept by Allen Bei*. The original `docs/demo.gif` is
left in place and is also not covered by any explicit license.

## 2. Localized runtime assets

| Asset | Local path | Source | License |
| --- | --- | --- | --- |
| MediaPipe Hands runtime, WASM, binarypb, packed data, lite/full `.tflite` | `public/mediapipe/hands/` | npm `@mediapipe/hands@0.4.1675469240` (Google LLC) | Apache-2.0 |
| HDR environment map `venice_sunset_1k.hdr` | `public/env/venice_sunset_1k.hdr` | Poly Haven, "Venice Sunset" by Greg Zaal — <https://polyhaven.com/a/venice_sunset> | CC0 |
| Cinzel 700 font | bundled by Vite from `@fontsource/cinzel@5.2.6` | Natanael Gama / Google Fonts | SIL OFL-1.1 |
| Playfair Display 500/700/900 fonts | bundled by Vite from `@fontsource/playfair-display@5.2.6` | Claus Eggers Sørensen / Google Fonts | SIL OFL-1.1 |

Tailwind CSS is compiled locally at build time (`tailwindcss@3.4.17`). The upstream CDN references
(`cdn.tailwindcss.com`, Google Fonts, jsDelivr, esm.sh, raw.githack.com) were removed. At runtime the page
requests only `/assets/*`, `/env/*`, and `/mediapipe/hands/*` from the local server.

## 3. Direct npm dependencies

| Package | Version | License |
| --- | --- | --- |
| `@mediapipe/hands` | 0.4.1675469240 | Apache-2.0 |
| `@mediapipe/drawing_utils` | 0.3.1675466124 | Apache-2.0 |
| `@mediapipe/camera_utils` | 0.3.1675466862 | Apache-2.0 |
| `@fontsource/cinzel` | 5.2.6 | OFL-1.1 |
| `@fontsource/playfair-display` | 5.2.6 | OFL-1.1 |
| `react` / `react-dom` | 19.3.1 | MIT |
| `three` | 0.182.0 | MIT |
| `@react-three/fiber` | 9.8.2 | MIT |
| `@react-three/drei` | 10.7.9 | MIT |
| `@react-three/postprocessing` | 3.2.2 | MIT |
| `postprocessing` | 6.39.6 | Zlib |
| `vite` | 6.4.6 | MIT |
| `@vitejs/plugin-react` | 5.2.0 | MIT |
| `typescript` | 5.8.3 | Apache-2.0 |
| `tailwindcss` | 3.4.17 | MIT |
| `postcss` / `autoprefixer` | 8.5.6 / 10.4.21 | MIT |
| `tsx` | 4.20.6 | MIT |
| `@types/node`, `@types/react`, `@types/react-dom`, `@types/three` | 22.x / 19.x / 19.x / 0.182.x | MIT |

`package-lock.json` audit (260 installed packages, including transitive): MIT 225 (+ `webgl-constants`,
MIT per its LICENSE file), ISC 14, Apache-2.0 12, BSD-3-Clause 3, OFL-1.1 2, Zlib 1, CC-BY-4.0 1, CC0-1.0 1.
No GPL/AGPL/LGPL packages were found. For complete texts, see each package under `node_modules/<pkg>/LICENSE`.
`@mediapipe/tasks-vision` remains only as a transitive dependency of `@react-three/drei`; it is not loaded
or bundled by this app.

## 4. Test fixtures

* `tests/fixtures/handLandmarks.ts`: landmark prototxt values from the MediaPipe test data
  (`google-ai-edge/mediapipe`, `mediapipe/tasks/testdata/vision`, Apache-2.0).
* `tests/fixtures/realImageLandmarks.ts`: 21-point outputs produced by the bundled MediaPipe Hands model
  from real hand photos used only for validation. Image sources:
  * Wikimedia Commons, `File:Left-palm.jpg` (CC BY-SA 4.0)
  * Wikimedia Commons, `File:Closed fist.jpg` (CC BY-SA 4.0)
  * Openverse result "fist hand white background" from Flickr (Public Domain Mark)
  Only derived landmark coordinates are stored in the repository, not the photos.

## 5. What this project does **not** claim

* No RKNN / NPU inference is implemented or claimed. The HUD reports `MediaPipe Hands Lite · CPU`;
  the RKNN backend is only an interface stub.
* FPS, CPU, GPU, and memory figures in README/benchmarks come from on-device measurements; where a
  recorded video file was used to emulate a camera, it is explicitly labeled as such.
