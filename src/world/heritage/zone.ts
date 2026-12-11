// 走廊判定：白堤 / 北山街沿线与孤山的建筑归入历史建筑造型范围。
// 规则（世界坐标）：孤山多边形内；距白堤中心线 45 m 内；北山街北侧 130 m 内；北山街南侧 40 m 内。
// 道路中心线取自烘焙数据中名为"北山街""白堤"的路段；线段统一按自西向东定向后用叉积判断南北。
import type { WorldData } from '../../data/loader';

export type Zone = 'gushan' | 'baidi' | 'beishan-n' | 'beishan-s';

/**
 * 孤山范围（西缘取 x=100，以包含西泠桥畔的慕才亭一带；南缘取到湖岸，以包含楼外楼、
 * 西泠印社前山建筑群与俞楼等临湖建筑）。
 */
const GUSHAN: [number, number][] = [
  [100, -1830],
  [330, -2060],
  [640, -2090],
  [900, -2000],
  [960, -1860],
  [880, -1790],
  [700, -1700],
  [520, -1650],
  [400, -1640],
  [250, -1650],
  [100, -1760],
];

/** 走廊粗包围盒：盒外直接判为不属于走廊。 */
const BOX = { x0: -1000, x1: 1750, z0: -3200, z1: -1550 };

type Seg = [number, number, number, number];

function segsOf(data: WorldData, name: string): Seg[] {
  const out: Seg[] = [];
  for (const r of data.roads) {
    if (r.name !== name) continue;
    const p = r.pts;
    for (let i = 0; i + 1 < p.length / 2; i++) {
      let ax = p[i * 2];
      let az = p[i * 2 + 1];
      let bx = p[i * 2 + 2];
      let bz = p[i * 2 + 3];
      if (bx < ax) {
        [ax, bx] = [bx, ax];
        [az, bz] = [bz, az];
      }
      if (Math.hypot(bx - ax, bz - az) < 0.05) continue;
      out.push([ax, az, bx - ax, bz - az]);
    }
  }
  return out;
}

function nearest(S: Seg[], x: number, z: number): { d: number; north: boolean; px: number; pz: number } {
  let best = Infinity;
  let side = 0;
  let qx = x;
  let qz = z;
  for (const [ax, az, bx, bz] of S) {
    const l2 = bx * bx + bz * bz;
    const t = Math.min(1, Math.max(0, ((x - ax) * bx + (z - az) * bz) / l2));
    const px = x - ax - bx * t;
    const pz = z - az - bz * t;
    const d = Math.hypot(px, pz);
    if (d < best) {
      best = d;
      side = px * bz - pz * bx;
      qx = x - px;
      qz = z - pz;
    }
  }
  return { d: best, north: side > 0, px: qx, pz: qz };
}

export interface Corridor {
  /** 所属分区；不在走廊内返回 null。 */
  zoneAt(x: number, z: number): Zone | null;
  /** 到北山街中心线的距离、所在侧与最近点（仅走廊范围内有意义）。 */
  beishan(x: number, z: number): { d: number; north: boolean; px: number; pz: number };
}

export function createCorridor(data: WorldData): Corridor {
  const beishan = segsOf(data, '北山街');
  const baidi = segsOf(data, '白堤');
  const inPoly = (x: number, z: number): boolean => {
    let inside = false;
    for (let i = 0, j = GUSHAN.length - 1; i < GUSHAN.length; j = i++) {
      const [xi, zi] = GUSHAN[i];
      const [xj, zj] = GUSHAN[j];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  };
  return {
    beishan: (x, z) => nearest(beishan, x, z),
    zoneAt(x, z) {
      if (x < BOX.x0 || x > BOX.x1 || z < BOX.z0 || z > BOX.z1) return null;
      if (inPoly(x, z)) return 'gushan';
      if (baidi.length && nearest(baidi, x, z).d < 45) return 'baidi';
      if (!beishan.length) return null;
      const s = nearest(beishan, x, z);
      if (s.d < 130 && s.north) return 'beishan-n';
      if (s.d < 40 && !s.north) return 'beishan-s';
      return null;
    },
  };
}
