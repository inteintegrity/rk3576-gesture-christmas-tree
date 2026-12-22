import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Environment } from '@react-three/drei';
import * as THREE from 'three';
import { GestureType } from '../types';
import { generateExplosionPositions, generateTreePositions, generateColors } from '../utils/geometry';

interface MagicSceneProps {
  gesture: GestureType;
  particleCount: number;
  useHdr: boolean;
}

const ROTATION_SLOTS = 16;

/**
 * Original instanced dodecahedron particles (gold metal + HDR environment +
 * Bloom) with a cheaper CPU update path:
 *  - positions are lerped directly in the Float32Array,
 *  - only 16 Euler rotations are evaluated per frame instead of 3000,
 *  - instance matrices are written directly with no Object3D/Matrix4 churn.
 */
const MagicScene: React.FC<MagicSceneProps> = ({ gesture, particleCount, useHdr }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const starRef = useRef<THREE.Group>(null);
  const gestureRef = useRef<GestureType>(gesture);

  useEffect(() => {
    if (gesture !== GestureType.NONE) gestureRef.current = gesture;
  }, [gesture]);

  const { explosionPos, treePos, colors, currentPositions, phase, rotationMatrices, euler } = useMemo(() => {
    const explosion = generateExplosionPositions(particleCount);
    const tree = generateTreePositions(particleCount);
    const palette = generateColors(particleCount);
    const phase = new Float32Array(particleCount);
    for (let i = 0; i < particleCount; i++) phase[i] = (i * 10) % (Math.PI * 2);
    return {
      explosionPos: explosion,
      treePos: tree,
      colors: palette,
      currentPositions: new Float32Array(explosion), // start in nebula state
      phase,
      rotationMatrices: Array.from({ length: ROTATION_SLOTS }, () => new THREE.Matrix4()),
      euler: new THREE.Euler(),
    };
  }, [particleCount]);

  // Static per-instance colors, updated only when particle count changes.
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    for (let i = 0; i < particleCount; i++) {
      const o = i * 3;
      // Linear RGB values from utils/geometry.ts (HDR 2.5x palette).
      mesh.setColorAt(i, new THREE.Color(colors[o], colors[o + 1], colors[o + 2]));
    }
    mesh.instanceColor!.needsUpdate = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Force the GPU buffer to be recreated for the current instance count.
    mesh.instanceMatrix.needsUpdate = true;
  }, [colors, particleCount]);

  useFrame((state, rawDelta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const delta = Math.min(rawDelta, 0.1);
    const time = state.clock.getElapsedTime();
    const isTree = gestureRef.current === GestureType.CLOSED;
    const target = isTree ? treePos : explosionPos;
    const pos = currentPositions;

    // Smooth exponential interpolation, equivalent to lerp(..., delta * 4) but
    // frame-rate independent. Inlined for tight-loop speed.
    const k = 1 - Math.exp(-4.0 * delta);

    // Quantized sparkle orientation: 16 rotations shared by all instances.
    for (let s = 0; s < ROTATION_SLOTS; s++) {
      euler.set(time * 0.2 + s * 3.1, time * 0.1 + s * 2.3, 0);
      rotationMatrices[s].makeRotationFromEuler(euler);
    }

    const matrixArray = mesh.instanceMatrix.array as Float32Array;
    const twinkleTime = time * 3.0;
    let o = 0;
    for (let i = 0; i < particleCount; i++) {
      const idx = i * 3;
      pos[idx] += (target[idx] - pos[idx]) * k;
      pos[idx + 1] += (target[idx + 1] - pos[idx + 1]) * k;
      pos[idx + 2] += (target[idx + 2] - pos[idx + 2]) * k;

      let scale: number;
      if (isTree) {
        scale = 0.5 + Math.sin(twinkleTime + phase[i]) * 0.2;
      } else {
        scale = 0.9;
      }
      if (i & 1) scale *= 0.8;

      const r = rotationMatrices[i & (ROTATION_SLOTS - 1)].elements;
      matrixArray[o] = r[0] * scale;
      matrixArray[o + 1] = r[1] * scale;
      matrixArray[o + 2] = r[2] * scale;
      matrixArray[o + 3] = 0;
      matrixArray[o + 4] = r[4] * scale;
      matrixArray[o + 5] = r[5] * scale;
      matrixArray[o + 6] = r[6] * scale;
      matrixArray[o + 7] = 0;
      matrixArray[o + 8] = r[8] * scale;
      matrixArray[o + 9] = r[9] * scale;
      matrixArray[o + 10] = r[10] * scale;
      matrixArray[o + 11] = 0;
      matrixArray[o + 12] = pos[idx];
      matrixArray[o + 13] = pos[idx + 1];
      matrixArray[o + 14] = pos[idx + 2];
      matrixArray[o + 15] = 1;
      o += 16;
    }
    mesh.instanceMatrix.needsUpdate = true;

    if (!isTree) {
      mesh.rotation.y = time * 0.05;
    } else {
      mesh.rotation.y += (0 - mesh.rotation.y) * (1 - Math.exp(-2.0 * delta));
    }

    const star = starRef.current;
    if (star) {
      const targetStarY = isTree ? 15.5 : 1000;
      const targetScale = isTree ? 1.5 : 0;
      const sk = 1 - Math.exp(-3.0 * delta);
      star.position.y += (targetStarY - star.position.y) * sk;
      const nextScale = star.scale.x + (targetScale - star.scale.x) * sk;
      star.scale.setScalar(nextScale);
      star.rotation.y += delta * 1.5;
    }
  });

  const envFile = `${import.meta.env.BASE_URL}env/venice_sunset_1k.hdr`;

  return (
    <>
      {/* Local HDR environment map (Poly Haven, CC0) replaces the CDN preset. */}
      {useHdr && <Environment files={envFile} />}

      <group>
        <instancedMesh ref={meshRef} args={[undefined, undefined, particleCount]} frustumCulled={false}>
          <dodecahedronGeometry args={[0.2, 0]} />
          <meshStandardMaterial
            toneMapped={false}
            roughness={0.05}
            metalness={1.0}
            envMapIntensity={1.5}
          />
        </instancedMesh>

        {/* Top star, lit when the tree is assembled */}
        <group ref={starRef} position={[0, 1000, 0]}>
          <mesh>
            <octahedronGeometry args={[1.5, 0]} />
            <meshBasicMaterial color="#FFD700" toneMapped={false} />
          </mesh>
          <pointLight color="#FFD700" intensity={10} distance={30} decay={2} />
        </group>
      </group>

      {/* Same key lighting as the original demo */}
      <ambientLight intensity={1.5} />
      <pointLight position={[10, 10, 10]} intensity={5} color="#ffffff" />
      <pointLight position={[-10, -10, -10]} intensity={5} color="#ff4444" />
      <pointLight position={[0, 20, 0]} intensity={5} color="#ffcc00" />
    </>
  );
};

export default MagicScene;
