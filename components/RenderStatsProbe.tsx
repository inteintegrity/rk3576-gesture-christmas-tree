import React, { MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';

interface RenderStatsProbeProps {
  counter: MutableRefObject<{ frames: number }>;
}

/**
 * Counts actual React Three Fiber render loop iterations (not browser rAF ticks)
 * without triggering React re-renders. App polls the counter twice per second.
 */
const RenderStatsProbe: React.FC<RenderStatsProbeProps> = ({ counter }) => {
  useFrame(() => {
    counter.current.frames++;
  });
  return null;
};

export default RenderStatsProbe;
