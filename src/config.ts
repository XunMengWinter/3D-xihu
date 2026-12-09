import world from './world.json';

export const W = world;
export const HALF = W.size / 2;
export const M_PER_DEG_LON = W.mPerDegLonBase * Math.cos((W.lat0 * Math.PI) / 180);
export const CELL = W.size / (W.terrainN - 1);
export const COARSE_CELL = CELL * 2;
export const CS = W.coarseSegments;
export const CN = CS + 1;

/** 渲染层：0 = 参与水面反射；1 = 不参与反射（道路、粒子、标签等）。 */
export const LAYER_REFLECT = 0;
export const LAYER_NO_REFLECT = 1;

export type QualityName = 'high' | 'medium' | 'low';

export interface QualitySettings {
  name: QualityName;
  pixelRatio: number;
  patchStride: number;
  reflection: number;
  shadowSize: number;
  treeNear: number;
  treeFar: number;
  bloom: boolean;
  msaa: number;
}

export const QUALITY: Record<QualityName, QualitySettings> = {
  high: { name: 'high', pixelRatio: 1, patchStride: 1, reflection: 0.5, shadowSize: 4096, treeNear: 300, treeFar: 780, bloom: true, msaa: 4 },
  medium: { name: 'medium', pixelRatio: 0.85, patchStride: 2, reflection: 0.35, shadowSize: 2048, treeNear: 230, treeFar: 600, bloom: true, msaa: 2 },
  low: { name: 'low', pixelRatio: 0.7, patchStride: 2, reflection: 0, shadowSize: 0, treeNear: 160, treeFar: 420, bloom: false, msaa: 0 },
};

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
