// 构建期与运行期共享的世界常量（运行期从 src/world.json 读取）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const W = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/world.json'), 'utf8'));
export const M_PER_DEG_LON = W.mPerDegLonBase * Math.cos((W.lat0 * Math.PI) / 180);
export const HALF = W.size / 2;
export const CELL = W.size / (W.terrainN - 1); // 10.25 m
export const COARSE_CELL = CELL * 2; // 20.5 m（粗网格单元 = 补丁对齐单位）

export function project(lat, lon) {
  return [(lon - W.lon0) * M_PER_DEG_LON, -(lat - W.lat0) * W.mPerDegLat];
}
export function unproject(x, z) {
  return [W.lat0 - z / W.mPerDegLat, W.lon0 + x / M_PER_DEG_LON];
}
export const CACHE = path.join(ROOT, 'data-cache');
export const OUT = path.join(ROOT, 'public/data');
