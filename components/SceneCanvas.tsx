import React, { MutableRefObject, memo } from 'react';
import { Canvas } from '@react-three/fiber';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import { OrbitControls } from '@react-three/drei';
import MagicScene from './MagicScene';
import RenderStatsProbe from './RenderStatsProbe';
import { GestureType } from '../types';

const CAMERA_PROPS = { position: [0, 0, 40] as [number, number, number], fov: 45, near: 0.1, far: 220 };
const GL_PROPS = {
  antialias: false,
  alpha: false,
  stencil: false,
  depth: true,
  powerPreference: 'high-performance' as const,
};

export interface SceneCanvasProps {
  gesture: GestureType;
  particleCount: number;
  useHdr: boolean;
  renderScale: number;
  bloomIntensity: number;
  bloomRadius: number;
  bloomThreshold: number;
  frameCounter: MutableRefObject<{ frames: number }>;
}

/**
 * Memoized 3D layer. HUD/FPS state updates re-render App but never reconcile the
 * R3F scene tree; only gesture or quality changes reach this component.
 */
const SceneCanvas: React.FC<SceneCanvasProps> = memo(
  ({ gesture, particleCount, useHdr, renderScale, bloomIntensity, bloomRadius, bloomThreshold, frameCounter }) => {
    const isOpen = gesture === GestureType.OPEN;
    return (
      <Canvas camera={CAMERA_PROPS} gl={GL_PROPS} dpr={renderScale} flat>
        <color attach="background" args={['#000000']} />
        <fog attach="fog" args={['#000000', 42, 115]} />

        <MagicScene gesture={gesture} particleCount={particleCount} useHdr={useHdr} />
        <RenderStatsProbe counter={frameCounter} />

        <OrbitControls
          enableZoom={false}
          enablePan={false}
          rotateSpeed={0.5}
          autoRotate={isOpen}
          autoRotateSpeed={0.5}
          maxPolarAngle={Math.PI / 1.5}
          minPolarAngle={Math.PI / 3}
        />

        <EffectComposer multisampling={0}>
          {bloomIntensity > 0 && (
            <Bloom
              mipmapBlur={false}
              resolutionScale={0.4}
              luminanceThreshold={bloomThreshold}
              luminanceSmoothing={0.55}
              intensity={bloomIntensity}
              radius={bloomRadius}
            />
          )}
          <Vignette eskil={false} offset={0.12} darkness={1.05} />
        </EffectComposer>
      </Canvas>
    );
  },
);

SceneCanvas.displayName = 'SceneCanvas';

export default SceneCanvas;
