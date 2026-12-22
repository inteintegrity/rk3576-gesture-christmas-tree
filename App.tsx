import React, { useCallback, useEffect, useRef, useState } from 'react';
import SceneCanvas from './components/SceneCanvas';
import HandController from './components/HandController';
import WelcomeScreen from './components/WelcomeScreen';
import { EMPTY_HAND_STATS, GestureType, HandStats } from './types';
import { QUALITY_ORDER, resolveConfig, withQuality } from './config';

type WebGLInfo = { renderer: string; status: 'ok' | 'unavailable' | 'checking' };

function readWebGLInfo(): WebGLInfo {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return { renderer: 'WebGL2 unavailable', status: 'unavailable' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { renderer, status: 'ok' };
  } catch {
    return { renderer: 'WebGL2 unavailable', status: 'unavailable' };
  }
}

function shortGpuName(renderer: string): string {
  return renderer.replace(/^ANGLE \(/, '').replace(/\)$/, '');
}

function App() {
  const [config, setConfig] = useState(() => resolveConfig());
  const [hasStarted, setHasStarted] = useState(() => config.autostart);
  const [gesture, setGesture] = useState<GestureType>(GestureType.OPEN);
  const [stats, setStats] = useState<HandStats>(EMPTY_HAND_STATS);
  const [renderFps, setRenderFps] = useState(0);
  const [showHud, setShowHud] = useState(config.showHud);
  const [gpu, setGpu] = useState<WebGLInfo>({ renderer: 'Detecting…', status: 'checking' });

  // Incremented inside the R3F render loop; polled twice per second.
  const frameCounter = useRef({ frames: 0 });

  useEffect(() => {
    setGpu(readWebGLInfo());
  }, []);

  useEffect(() => {
    let lastTime = performance.now();
    let lastFrames = frameCounter.current.frames;
    const id = window.setInterval(() => {
      const now = performance.now();
      const frames = frameCounter.current.frames;
      const dt = now - lastTime;
      if (dt > 0) setRenderFps(Math.round(((frames - lastFrames) * 1000) / dt));
      lastTime = now;
      lastFrames = frames;
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  // Stable callback: HandController reads it via a ref, so gesture state updates
  // re-render the UI but never restart the camera or MediaPipe pipeline.
  const handleGestureChange = useCallback((newGesture: GestureType) => {
    if (newGesture === GestureType.NONE) return;
    setGesture((prev) => (prev === newGesture ? prev : newGesture));
  }, []);

  const handleStats = useCallback((next: HandStats) => {
    setStats(next);
  }, []);

  const handleStart = useCallback(() => setHasStarted(true), []);

  // Keyboard controls: F = fullscreen, H = hide/show debug HUD, 1-4 = quality.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const key = event.key.toLowerCase();

      if (key === 'f') {
        if (!document.fullscreenElement) {
          void document.documentElement.requestFullscreen?.().catch(() => undefined);
        } else {
          void document.exitFullscreen?.().catch(() => undefined);
        }
      } else if (key === 'h') {
        setShowHud((visible) => !visible);
      } else if (key >= '1' && key <= '4') {
        const quality = QUALITY_ORDER[Number(key) - 1];
        setConfig((prev) => withQuality(prev, quality));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isOpen = gesture === GestureType.OPEN;
  const stableLabel = isOpen ? 'OPEN HAND' : 'FIST';
  const currentGestureLabel = !hasStarted
    ? 'STANDBY'
    : stats.status !== 'running'
      ? 'STARTING'
      : stats.handPresent
        ? stableLabel
        : 'NO HAND';

  return (
    <div className={`w-full h-screen bg-black relative overflow-hidden font-sans select-none ${showHud ? '' : 'cursor-none'}`}>
      {/* 3D Scene (memoized: HUD updates never re-render the WebGL tree) */}
      <div className="absolute inset-0 z-0">
        <SceneCanvas
          gesture={gesture}
          particleCount={config.particleCount}
          useHdr={config.useHdr}
          renderScale={config.renderScale}
          bloomIntensity={config.bloomIntensity}
          bloomRadius={config.bloomRadius}
          bloomThreshold={config.bloomThreshold}
          frameCounter={frameCounter}
        />
      </div>

      {/* Always-on promo framing: title + hardware credit stay visible for recording. */}
      {hasStarted && (
        <div className="absolute inset-x-0 top-5 md:top-8 z-10 pointer-events-none flex flex-col items-center">
          <h1 className="font-christmas text-3xl md:text-5xl lg:text-6xl text-gold tracking-[0.18em] opacity-95">
            MERRY CHRISTMAS
          </h1>
          <p className="mt-2 text-[10px] md:text-xs tracking-[0.36em] text-white/35 font-mono uppercase">
            Powered by reComputer RK3576
          </p>
        </div>
      )}

      {/* Debug / status HUD (H to hide for clean recordings). Hand tracking keeps running. */}
      {hasStarted && (
        <div
          className={`absolute inset-0 z-10 pointer-events-none p-4 md:p-8 flex flex-col justify-end hud-fade ${showHud ? '' : 'hud-hidden'}`}
        >
          <div className="flex flex-col lg:flex-row items-start lg:items-end justify-between gap-4 w-full">
            {/* Status + sensor + metrics */}
            <div className="glass-panel rounded-2xl p-4 md:p-5 flex flex-col gap-4 w-full max-w-[380px]">
              <div className="flex items-center gap-2.5">
                <div
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-all duration-300 ${
                    isOpen
                      ? 'border-red-400/70 bg-red-950/40 shadow-[0_0_16px_rgba(220,20,60,0.35)]'
                      : 'border-white/10 bg-black/40 opacity-45'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${isOpen ? 'bg-red-400 animate-pulse-dot' : 'bg-red-900'}`} />
                  <span className="text-white font-mono text-[11px] tracking-[0.2em]">EXPLODE</span>
                </div>
                <div
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-all duration-300 ${
                    !isOpen
                      ? 'border-emerald-400/70 bg-emerald-950/40 shadow-[0_0_16px_rgba(50,205,50,0.35)]'
                      : 'border-white/10 bg-black/40 opacity-45'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${!isOpen ? 'bg-emerald-400 animate-pulse-dot' : 'bg-emerald-900'}`} />
                  <span className="text-white font-mono text-[11px] tracking-[0.2em]">TREE</span>
                </div>
                <span className="ml-auto text-[10px] font-mono tracking-widest text-white/35 uppercase">{config.quality}</span>
              </div>

              <HandController
                onGestureChange={handleGestureChange}
                onStats={handleStats}
                active={hasStarted && config.tracking}
                config={config}
                hidePreview={!showHud}
              />

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-white/[0.04] border border-white/5 px-3 py-2.5">
                  <div className="text-[9px] font-mono tracking-[0.18em] text-white/40">RENDER FPS</div>
                  <div className={`mt-1 font-mono text-2xl leading-none ${renderFps >= 30 ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {renderFps}
                  </div>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/5 px-3 py-2.5">
                  <div className="text-[9px] font-mono tracking-[0.18em] text-white/40">HAND FPS</div>
                  <div className={`mt-1 font-mono text-2xl leading-none ${stats.detectionFps >= 10 ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {stats.detectionFps.toFixed(1)}
                  </div>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/5 px-3 py-2.5">
                  <div className="text-[9px] font-mono tracking-[0.18em] text-white/40">GESTURE</div>
                  <div className={`mt-1.5 font-mono text-[13px] leading-none tracking-wide ${stats.handPresent ? 'text-gold' : 'text-white/45'}`}>
                    {currentGestureLabel}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[10px] font-mono text-white/40">
                <span>
                  {stats.status === 'error'
                    ? 'CAMERA ERROR'
                    : `INFER ${stats.inferenceMs.toFixed(0)} ms · CONFIRM ${stats.confirmProgress}/${stats.confirmTarget}`}
                </span>
                <span>{stats.handPresent ? `${stats.extendedFingers}/4 FINGERS` : 'SHOW YOUR HAND'}</span>
              </div>

              <p className="text-white/35 text-[11px] leading-relaxed font-mono">
                Open hand <span className="text-gold/70">→</span> Nebula · Fist <span className="text-gold/70">→</span> Tree
                <br />
                <span className="text-white/25">F fullscreen on/off · H hide HUD · 1–4 quality</span>
              </p>
            </div>

            {/* Hardware / rendering info */}
            <div className="glass-panel rounded-2xl px-4 py-3 text-right font-mono text-[10px] leading-relaxed text-white/45 max-w-[360px] hidden sm:block">
              <p className="text-gold/70 tracking-[0.2em]">RECHOMPUTER RK3576 · WEBGL2</p>
              <p className="mt-1 text-white/55" title={gpu.renderer}>{shortGpuName(gpu.renderer)}</p>
              <p className="mt-1">
                {config.particleCount} particles · {config.renderScale.toFixed(2)}× render · Bloom {config.bloomIntensity.toFixed(2)}
              </p>
              <p>
                {config.tracker === 'rknn'
                  ? 'Hand tracker: RKNN NPU (RKNPU2) · native service'
                  : 'Hand tracker: MediaPipe Hands Lite · CPU'}
              </p>
              <p className="text-white/25">Render FPS counts R3F frames · Hand FPS counts completed detections</p>
            </div>
          </div>
        </div>
      )}

      {/* Welcome Screen */}
      {!hasStarted && <WelcomeScreen onStart={handleStart} qualityLabel={config.label} />}
    </div>
  );
}

export default App;
