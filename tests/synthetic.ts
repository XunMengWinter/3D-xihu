import { W } from '../src/config';
import type { Meta, WorldData } from '../src/data/loader';
import { HeightField } from '../src/world/heightfield';

export const WATER_LEVEL = 12;

/**
 * 合成世界，用于高度场的受控测试：
 * - 粗网格全域 20 m；
 * - 盆地补丁 x,z ∈ [-1000, 1000]，格距 10 m，高度 = 5 m + 0.1 m × 列号；
 * - SDF 中央 17×17 像素为水域（0），其余为陆地（255）。
 */
export function makeSyntheticWorld(): { data: WorldData; hf: HeightField } {
  const N = W.terrainN;
  const terrain = new Int16Array(N * N).fill(200);
  const w = 201;
  const h = 201;
  const cell = 10;
  const patch = new Int16Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) patch[j * w + i] = 50 + i;
  const n = 64;
  const sdf = new Uint8Array(n * n).fill(255);
  for (let j = 24; j <= 40; j++) for (let i = 24; i <= 40; i++) sdf[j * n + i] = 0;
  const meta = {
    generatedAt: 'test',
    sources: {},
    waterLevel: WATER_LEVEL,
    patch: { x0: -1000, z0: -1000, x1: 1000, z1: 1000, nx: 200, nz: 200, subdiv: 1, w, h, cell },
    sdf: { n, range: 40 },
    counts: {},
    roadNames: [],
    roadClasses: [],
  } as unknown as Meta;
  const data = {
    meta,
    terrain,
    patch,
    sdf,
    sdfSize: n,
    landcover: new Uint8ClampedArray(0),
    landcoverSize: n,
    roads: [],
    buildings: [],
    water: [],
    bridges: [],
    landmarks: [],
    trees: { count: 0, x: new Uint16Array(0), z: new Uint16Array(0), species: new Uint8Array(0), size: new Uint8Array(0), rot: new Uint16Array(0) },
    minimap: null,
  } as unknown as WorldData;
  return { data, hf: new HeightField(data) };
}
