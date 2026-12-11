// 历史建筑系统：白堤 / 北山街 / 孤山一带的建筑按真实形制重新建模，并接管其 OSM 轮廓。
// - 带名建筑：specs.ts 中逐栋声明（层数、屋顶、墙面、标志构件），依据实景照片与公开资料；
// - 无名建筑：styles.ts 按分区统一换成民国别墅风 / 江南风造型；
// - 返回 taken：被接管的轮廓集合，createBuildings 据此跳过，保证每个轮廓只渲染一次。
import * as THREE from 'three';
import type { Building, WorldData } from '../../data/loader';
import type { HeightField } from '../heightfield';
import { Geo } from '../geo';
import { HERITAGE_EXTRAS, Frame, block, dormer, chimney, porch, balcony, faceDir, faceLen } from './kit';
import type { BlockStyle } from './kit';
import { coverBlocks, minAreaObb, polyArea, ringCount } from './shapes';
import type { Block, Obb } from './shapes';
import { createHeritageMaterial } from './material';
import { createCorridor } from './zone';
import { autoStyle } from './styles';
import type { AutoExtras } from './styles';
import { NAMED, faceToward } from './specs';
import type { SpecCtx } from './specs';

const TILE = 500;

export interface HeritageSystem {
  group: THREE.Group;
  /** 被接管的 OSM 轮廓。 */
  taken: Set<Building>;
  /** 带名建筑栋数。 */
  named: number;
  /** 无名建筑栋数。 */
  unnamed: number;
  /** 未匹配到轮廓的带名建筑 id。 */
  unmatched: string[];
}

interface Cand {
  b: Building;
  n: number;
  cx: number;
  cz: number;
  gy: number;
  gmax: number;
  used: boolean;
}

/** 朝南（+z）的立面编号。 */
function southFace(f: Frame): number {
  let best = 0;
  let bz = -Infinity;
  for (let k = 0; k < 4; k++) {
    const [dx, dz] = faceDir(k);
    const w = f.d(dx, 0, dz);
    if (w[2] > bz) {
      bz = w[2];
      best = k;
    }
  }
  return best;
}

function addExtras(g: Geo, f: Frame, blk: Block, s: BlockStyle, r: { eave: number; top: number }, ex: AutoExtras): void {
  if (!ex.chimney && !ex.dormers && !ex.porch && !ex.balcony) return;
  const front = s.front ?? 0;
  const len = faceLen(front, blk.hw, blk.hd);
  if (ex.porch) porch(g, f, front, blk.hw, blk.hd, s, len / 2, Math.min(4.2, len * 0.4), 1.6);
  if (ex.balcony && s.storeys >= 2) balcony(g, f, front, blk.hw, blk.hd, len / 2, Math.min(4.5, len * 0.45), s.plinth + s.floorH, 1.1);
  if (ex.chimney) chimney(g, f, blk.hw * 0.5, r.eave + (r.top - r.eave) * 0.4, blk.hd * 0.15, 1.8, s);
  if (ex.dormers > 0) {
    // 屋脊沿局部 z 时坡面朝 ±x：转 90° 后再开老虎窗
    const f2 = blk.longZ ? new Frame(blk.cx, f.y, blk.cz, blk.rot + Math.PI / 2) : f;
    const halfLen = blk.longZ ? blk.hd : blk.hw;
    const halfDepth = blk.longZ ? blk.hw : blk.hd;
    const sz = blk.longZ ? (front === 1 ? 1 : -1) : front === 0 ? -1 : 1;
    const yD = r.eave + (r.top - r.eave) * 0.5;
    for (let i = 0; i < ex.dormers; i++) {
      const x = -halfLen + ((i + 1) * 2 * halfLen) / (ex.dormers + 1);
      dormer(g, f2, x, yD, sz * halfDepth * 0.5, sz, s, 1.3);
    }
  }
}

export function createHeritage(data: WorldData, hf: HeightField): HeritageSystem {
  const group = new THREE.Group();
  group.name = 'heritage';
  const material = createHeritageMaterial();
  const corridor = createCorridor(data);
  const tiles = new Map<number, Geo>();
  const geoAt = (x: number, z: number): Geo => {
    const tk = Math.floor((x + 5250) / TILE) * 100 + Math.floor((z + 5250) / TILE);
    let g = tiles.get(tk);
    if (!g) {
      g = new Geo(HERITAGE_EXTRAS);
      tiles.set(tk, g);
    }
    return g;
  };

  // 候选：全部建筑（与 createBuildings 一致地剔除水体中的建筑）
  const cands: Cand[] = [];
  for (const b of data.buildings) {
    const n = ringCount(b.pts);
    if (n < 3) continue;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < n; i++) {
      cx += b.pts[i * 2];
      cz += b.pts[i * 2 + 1];
    }
    cx /= n;
    cz /= n;
    if (hf.inBasin(cx, cz) && hf.sdfAt(cx, cz) < -2) continue;
    const gy = hf.heightAt(cx, cz);
    let gmax = gy;
    for (let i = 0; i < n; i++) gmax = Math.max(gmax, hf.heightAt(b.pts[i * 2], b.pts[i * 2 + 1]));
    cands.push({ b, n, cx, cz, gy, gmax, used: false });
  }
  const obbOf = (c: Cand): Obb | null => minAreaObb(c.b.pts, c.n);
  /** 指向最近水面的方向（按水体距离场在 60 m 外取最小值）。 */
  const waterDir = (x: number, z: number): [number, number] => {
    let best = Infinity;
    let dir: [number, number] = [0, 1];
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const px = x + Math.cos(a) * 60;
      const pz = z + Math.sin(a) * 60;
      const d = hf.inBasin(px, pz) ? hf.sdfAt(px, pz) : 1000;
      if (d < best) {
        best = d;
        dir = [Math.cos(a), Math.sin(a)];
      }
    }
    return dir;
  };

  const taken = new Set<Building>();
  const unmatched: string[] = [];
  let named = 0;

  // ── 带名建筑 ──
  for (const spec of NAMED) {
    const [ax, az] = spec.at;
    let best: Cand | null = null;
    if (spec.take !== false) {
      let bd = spec.radius ?? 8;
      for (const c of cands) {
        if (c.used) continue;
        const d = Math.hypot(c.cx - ax, c.cz - az);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (best) {
        best.used = true;
        taken.add(best.b);
      } else unmatched.push(spec.id);
    }
    const obb = best ? obbOf(best) : null;
    const cx = obb ? obb.cx : best ? best.cx : ax;
    const cz = obb ? obb.cz : best ? best.cz : az;
    const rot = obb ? Math.atan2(-obb.az, obb.ax) : (spec.rot ?? 0);
    const y = best ? best.gy : hf.heightAt(ax, az);
    const found = best ? 2 + (best.gmax - best.gy) : 2;
    const road = corridor.beishan(cx, cz);
    const rl = Math.hypot(road.px - cx, road.pz - cz);
    const toWater = waterDir(cx, cz);
    const ctx: SpecCtx = {
      g: geoAt(cx, cz),
      y,
      found,
      obb,
      frame: new Frame(cx, y, cz, rot),
      blocks: best && obb ? coverBlocks(best.b.pts, best.n, obb).blocks : [],
      h: best ? best.b.h : 0,
      toRoad: rl > 1 && rl < 260 ? [(road.px - cx) / rl, (road.pz - cz) / rl] : toWater,
      toWater,
      ground: (x, z) => hf.heightAt(x, z),
    };
    spec.build(ctx);
    named++;
  }

  // ── 无名建筑 ──
  let unnamed = 0;
  for (const c of cands) {
    if (c.used) continue;
    const zone = corridor.zoneAt(c.cx, c.cz);
    if (!zone) continue;
    const obb = obbOf(c);
    if (!obb) continue;
    const { blocks } = coverBlocks(c.b.pts, c.n, obb);
    if (!blocks.length) continue;
    const area = polyArea(c.b.pts, c.n);
    const sv = Math.sin(c.cx * 12.9898 + c.cz * 78.233) * 43758.5453;
    const seed = sv - Math.floor(sv);
    const { style, winFront, extras } = autoStyle(zone, area, seed, obb.la * 2);
    // 正面朝向：北山街沿线朝街道，其余朝南（湖面一侧）
    let toward: [number, number] = [0, 1];
    if (zone === 'beishan-n' || zone === 'beishan-s') {
      const q = corridor.beishan(c.cx, c.cz);
      const l = Math.hypot(q.px - c.cx, q.pz - c.cz);
      if (l > 1) toward = [(q.px - c.cx) / l, (q.pz - c.cz) / l];
    }
    const g = geoAt(c.cx, c.cz);
    const found = 2 + (c.gmax - c.gy);
    const biggest = blocks[0].hw * blocks[0].hd;
    blocks.forEach((blk, i) => {
      const f = new Frame(blk.cx, c.gy, blk.cz, blk.rot);
      const s: BlockStyle = { ...style, seed: style.seed + i * 0.173, front: faceToward(f, toward[0], toward[1]), winFront };
      if (i > 0 && blk.hw * blk.hd < biggest * 0.45) {
        // 附属体块：降一层、简化
        s.storeys = Math.max(1, style.storeys - 1);
        s.front = undefined;
        s.winFront = undefined;
        if (s.roof === 'xieshan') s.roof = 'hip';
      }
      const r = block(g, f, blk.hw, blk.hd, s, found);
      if (i === 0) addExtras(g, f, blk, s, r, extras);
    });
    taken.add(c.b);
    unnamed++;
  }

  for (const g of tiles.values()) {
    if (!g.vertexCount) continue;
    const mesh = new THREE.Mesh(g.build(), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  return { group, taken, named, unnamed, unmatched };
}
