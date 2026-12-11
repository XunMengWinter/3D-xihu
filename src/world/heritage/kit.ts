// 历史建筑构件库：带窗格的墙身、多种屋顶（庑殿 / 四坡 / 歇山 / 悬山 / 硬山 / 平顶女儿墙）与
// 老虎窗、烟囱、门廊、阳台、塔楼、拱券柱廊等。全部在"体块局部坐标系"里建模，
// 由 Frame 变换到世界坐标；所有面片按给定朝向决定绕序，因此局部坐标镜像也不影响法线。
import { Geo } from '../geo';
import type { Extras, V3 } from '../geo';

export type RGB = [number, number, number];

/** 顶点属性：颜色、夜间自发光、材质类别、墙面坐标（沿墙米数 / 离地米数）、窗格参数（开间 / 层高 / 样式 / 随机种子）。 */
export const HERITAGE_EXTRAS: Record<string, number> = { color: 3, aGlow: 1, aKind: 1, aUV: 2, aWin: 4 };

/** 材质类别（着色器按此区分）：墙 / 瓦屋面 / 抹灰线脚 / 玻璃 / 石作。 */
export const KIND = { wall: 0, roof: 1, trim: 2, glass: 3, stone: 4 } as const;

/** 窗格样式：0 无窗 / 1 竖长方窗 / 2 拱券窗 / 3 中式花格窗 / 4 柱廊后的暗开间 / 5 横向长窗 / 6 方窗 / 7 墨绿漆花格窗。 */
export const WIN = { none: 0, tall: 1, arch: 2, lattice: 3, arcade: 4, strip: 5, square: 6, latticeGreen: 7 } as const;

export const P = {
  white: [0.86, 0.85, 0.81] as RGB,
  greyBrick: [0.4, 0.42, 0.43] as RGB,
  redBrick: [0.55, 0.3, 0.24] as RGB,
  cream: [0.79, 0.73, 0.6] as RGB,
  stucco: [0.66, 0.66, 0.64] as RGB,
  stone: [0.56, 0.55, 0.51] as RGB,
  stoneDark: [0.4, 0.39, 0.37] as RGB,
  tileDark: [0.17, 0.18, 0.2] as RGB,
  tileRed: [0.47, 0.21, 0.16] as RGB,
  tileGreen: [0.13, 0.23, 0.18] as RGB,
  tileGrey: [0.3, 0.31, 0.33] as RGB,
  wood: [0.3, 0.18, 0.11] as RGB,
  redWood: [0.47, 0.13, 0.09] as RGB,
  iron: [0.11, 0.11, 0.12] as RGB,
  glass: [0.09, 0.11, 0.14] as RGB,
  flat: [0.37, 0.37, 0.38] as RGB,
};

export const tint = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

export function ex(color: RGB, kind: number, glow = 0): Extras {
  return { color, aGlow: glow, aKind: kind };
}

export function wallEx(color: RGB, u: number, v: number, win: [number, number, number, number]): Extras {
  return { color, aGlow: 0, aKind: KIND.wall, aUV: [u, v], aWin: win };
}

/** 不开窗的墙面：aUV.y 取墙脚以上的高度，着色器据此做墙脚旧化，v 缺省按 1.5 m（墙身上部）。 */
export function plainWall(color: RGB, u = 0, v = 1.5): Extras {
  return { color, aGlow: 0, aKind: KIND.wall, aUV: [u, v], aWin: [0, 0, 0, 0] };
}

/** 体块局部坐标系：局部 x 轴在世界中的方向为 (cos rot, -sin rot)。 */
export class Frame {
  private readonly c: number;
  private readonly s: number;
  constructor(
    readonly cx: number,
    readonly y: number,
    readonly cz: number,
    readonly rot: number,
  ) {
    this.c = Math.cos(rot);
    this.s = Math.sin(rot);
  }
  p(x: number, y: number, z: number): V3 {
    return [this.cx + x * this.c + z * this.s, this.y + y, this.cz - x * this.s + z * this.c];
  }
  d(x: number, y: number, z: number): V3 {
    return [x * this.c + z * this.s, y, -x * this.s + z * this.c];
  }
}

/** 四边形，按朝向 dir 决定绕序；e 可为逐顶点属性。 */
export function quad(g: Geo, p: V3[], dir: V3, e: Extras | Extras[]): void {
  const ux = p[1][0] - p[0][0];
  const uy = p[1][1] - p[0][1];
  const uz = p[1][2] - p[0][2];
  const vx = p[3][0] - p[0][0];
  const vy = p[3][1] - p[0][1];
  const vz = p[3][2] - p[0][2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-7) return;
  nx /= l;
  ny /= l;
  nz /= l;
  const flip = nx * dir[0] + ny * dir[1] + nz * dir[2] < 0;
  if (flip) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const ea = Array.isArray(e) ? e : null;
  const order = flip ? [0, 3, 2, 1] : [0, 1, 2, 3];
  const id = order.map((i) => g.v(p[i][0], p[i][1], p[i][2], nx, ny, nz, ea ? ea[i] : (e as Extras)));
  g.quad(id[0], id[1], id[2], id[3]);
}

export function tri(g: Geo, p: V3[], dir: V3, e: Extras): void {
  const ux = p[1][0] - p[0][0];
  const uy = p[1][1] - p[0][1];
  const uz = p[1][2] - p[0][2];
  const vx = p[2][0] - p[0][0];
  const vy = p[2][1] - p[0][1];
  const vz = p[2][2] - p[0][2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-7) return;
  nx /= l;
  ny /= l;
  nz /= l;
  if (nx * dir[0] + ny * dir[1] + nz * dir[2] < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
    g.triFlat(p[0], p[2], p[1], e);
    return;
  }
  g.triFlat(p[0], p[1], p[2], e);
}

/** 局部坐标轴对齐的盒子（中心 x,z；底面 y；尺寸 sx,sy,sz）。 */
export function fbox(g: Geo, f: Frame, x: number, y: number, z: number, sx: number, sy: number, sz: number, e: Extras, bottom = false): void {
  const hx = sx / 2;
  const hz = sz / 2;
  const y1 = y + sy;
  quad(g, [f.p(x - hx, y1, z - hz), f.p(x - hx, y1, z + hz), f.p(x + hx, y1, z + hz), f.p(x + hx, y1, z - hz)], [0, 1, 0], e);
  if (bottom) quad(g, [f.p(x - hx, y, z - hz), f.p(x + hx, y, z - hz), f.p(x + hx, y, z + hz), f.p(x - hx, y, z + hz)], [0, -1, 0], e);
  quad(g, [f.p(x + hx, y, z + hz), f.p(x + hx, y, z - hz), f.p(x + hx, y1, z - hz), f.p(x + hx, y1, z + hz)], f.d(1, 0, 0), e);
  quad(g, [f.p(x - hx, y, z - hz), f.p(x - hx, y, z + hz), f.p(x - hx, y1, z + hz), f.p(x - hx, y1, z - hz)], f.d(-1, 0, 0), e);
  quad(g, [f.p(x - hx, y, z + hz), f.p(x + hx, y, z + hz), f.p(x + hx, y1, z + hz), f.p(x - hx, y1, z + hz)], f.d(0, 0, 1), e);
  quad(g, [f.p(x + hx, y, z - hz), f.p(x - hx, y, z - hz), f.p(x - hx, y1, z - hz), f.p(x + hx, y1, z - hz)], f.d(0, 0, -1), e);
}

function upNormal(p0: V3, p1: V3, p3: V3): V3 {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p3[0] - p0[0];
  const vy = p3[1] - p0[1];
  const vz = p3[2] - p0[2];
  let n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(n[0], n[1], n[2]);
  if (l < 1e-7) return [0, 1, 0];
  const s = n[1] < 0 ? -1 / l : 1 / l;
  n = [n[0] * s, n[1] * s, n[2] * s];
  return n;
}

/**
 * 两圈同点数的环之间的屋面：凹曲坡面（curve 越小越凹）+ 檐口封板。
 * 顶点属性 aUV.y 为沿坡面的距离（着色器据此画瓦垄）。
 */
export function roofRing(g: Geo, outer: V3[], inner: V3[], e: Extras, curve = 0.4, fascia = 0, fasciaE?: Extras): void {
  const N = outer.length;
  let u = 0;
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const A = outer[i];
    const B = outer[j];
    const C = inner[j];
    const D = inner[i];
    const uA = u;
    const uB = u + Math.hypot(B[0] - A[0], B[2] - A[2]);
    u = uB;
    const MA: V3 = [A[0] + (D[0] - A[0]) * 0.5, A[1] + (D[1] - A[1]) * curve, A[2] + (D[2] - A[2]) * 0.5];
    const MB: V3 = [B[0] + (C[0] - B[0]) * 0.5, B[1] + (C[1] - B[1]) * curve, B[2] + (C[2] - B[2]) * 0.5];
    const L1 = Math.hypot(D[0] - A[0], D[1] - A[1], D[2] - A[2]) * 0.5;
    const L2 = Math.hypot(D[0] - A[0], D[1] - A[1], D[2] - A[2]) * 0.5;
    const eA = { ...e, aUV: [uA, 0] };
    const eB = { ...e, aUV: [uB, 0] };
    const eM = { ...e, aUV: [(uA + uB) / 2, L1] };
    const eD = { ...e, aUV: [uA, L1 + L2] };
    const eC = { ...e, aUV: [uB, L1 + L2] };
    // 原始法线（不强制朝上）：局部坐标系可能镜像，绕序必须按原始法线决定
    const ux = B[0] - A[0];
    const uy = B[1] - A[1];
    const uz = B[2] - A[2];
    const vx = D[0] - A[0];
    const vy = D[1] - A[1];
    const vz = D[2] - A[2];
    const rx = uy * vz - uz * vy;
    const ry = uz * vx - ux * vz;
    const rz = ux * vy - uy * vx;
    const rl = Math.hypot(rx, ry, rz);
    // 退化（内圈塌到外圈边上）或近竖直的条带（山墙端）不生成屋面
    if (rl > 1e-6 && Math.abs(ry) / rl > 0.05) {
      const n1 = upNormal(A, B, MA);
      const n2 = upNormal(MA, MB, D);
      const nm: V3 = [n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]];
      const l = Math.hypot(nm[0], nm[1], nm[2]) || 1;
      const nmid: V3 = [nm[0] / l, nm[1] / l, nm[2] / l];
      const flip = ry < 0;
      const a = g.v(A[0], A[1], A[2], n1[0], n1[1], n1[2], eA);
      const b = g.v(B[0], B[1], B[2], n1[0], n1[1], n1[2], eB);
      const mb = g.v(MB[0], MB[1], MB[2], nmid[0], nmid[1], nmid[2], eM);
      const ma = g.v(MA[0], MA[1], MA[2], nmid[0], nmid[1], nmid[2], eM);
      const c = g.v(C[0], C[1], C[2], n2[0], n2[1], n2[2], eC);
      const d = g.v(D[0], D[1], D[2], n2[0], n2[1], n2[2], eD);
      if (!flip) {
        g.tri(a, b, mb);
        g.tri(a, mb, ma);
        g.tri(ma, mb, c);
        g.tri(ma, c, d);
      } else {
        g.tri(a, mb, b);
        g.tri(a, ma, mb);
        g.tri(ma, c, mb);
        g.tri(ma, d, c);
      }
    }
    const fdir: V3 = [(A[0] + B[0]) / 2 - (C[0] + D[0]) / 2, 0, (A[2] + B[2]) / 2 - (C[2] + D[2]) / 2];
    if (fascia > 0 && Math.hypot(fdir[0], fdir[2]) > 1e-4) {
      const dir: V3 = fdir;
      quad(g, [[A[0], A[1] - fascia, A[2]], [B[0], B[1] - fascia, B[2]], B, A], dir, fasciaE ?? e);
    }
  }
}

export type RoofKind = 'hip' | 'wudian' | 'gable' | 'hard-gable' | 'xieshan' | 'pyramid' | 'flat' | 'none';

export interface BlockStyle {
  storeys: number;
  floorH: number;
  /** 目标开间宽度（米）。 */
  bay: number;
  /** 窗格样式（WIN）。 */
  win: number;
  wall: RGB;
  trim: RGB;
  base: RGB;
  roof: RoofKind;
  tile: RGB;
  /** 屋顶起坡高度；0 表示按进深自动取。 */
  rise: number;
  overhang: number;
  /** 翼角起翘（米）。 */
  upturn: number;
  /** 屋面凹曲程度：0.5 为直坡，越小越凹。 */
  curve: number;
  /** 台基高度（米）。 */
  plinth: number;
  /** 随机种子（窗灯分布等）。 */
  seed: number;
  cornice?: boolean;
  /** 中式正脊。 */
  ridge?: boolean;
  /** 正脊颜色（缺省同瓦色），如琉璃剪边。 */
  ridgeColor?: RGB;
  /** 正面所在立面（0 = -z，1 = +x，2 = +z，3 = -x），用于正面的窗格样式覆盖。 */
  front?: number;
  winFront?: number;
  column?: RGB;
  parapet?: number;
}

/** 立面坐标 → 局部坐标。face：0 = -z，1 = +x，2 = +z，3 = -x；s 沿立面，d 向外。 */
export function facePoint(face: number, hw: number, hd: number, s: number, d: number): [number, number] {
  switch (face) {
    case 0:
      return [hw - s, -hd - d];
    case 1:
      return [hw + d, -hd + s];
    case 2:
      return [-hw + s, hd + d];
    default:
      return [-hw - d, hd - s];
  }
}
export const faceDir = (face: number): [number, number] => (face === 0 ? [0, -1] : face === 1 ? [1, 0] : face === 2 ? [0, 1] : [-1, 0]);
export const faceLen = (face: number, hw: number, hd: number): number => (face % 2 === 0 ? 2 * hw : 2 * hd);

function ring8(a: number, b: number, y: number, up: number, R: (x: number, y: number, z: number) => V3): V3[] {
  return [R(a, y + up, b), R(0, y, b), R(-a, y + up, b), R(-a, y, 0), R(-a, y + up, -b), R(0, y, -b), R(a, y + up, -b), R(a, y, 0)];
}
function ringRidge(rl: number, y: number, R: (x: number, y: number, z: number) => V3): V3[] {
  return [R(rl, y, 0), R(0, y, 0), R(-rl, y, 0), R(-rl, y, 0), R(-rl, y, 0), R(0, y, 0), R(rl, y, 0), R(rl, y, 0)];
}
function ringRect(a: number, b: number, y: number, R: (x: number, y: number, z: number) => V3): V3[] {
  return [R(a, y, b), R(0, y, b), R(-a, y, b), R(-a, y, 0), R(-a, y, -b), R(0, y, -b), R(a, y, -b), R(a, y, 0)];
}

/**
 * 矩形体块：台基 + 带窗格的墙身 + 檐口线脚 + 屋顶。f 为体块中心与室内地坪标高。
 * 返回檐口与屋脊的相对标高。
 */
export function block(g: Geo, f: Frame, hw: number, hd: number, s: BlockStyle, found = 4): { eave: number; top: number } {
  const pl = s.plinth;
  const H = s.storeys * s.floorH;
  const eave = pl + H;
  const trimE = ex(s.trim, KIND.trim);
  for (let face = 0; face < 4; face++) {
    const len = faceLen(face, hw, hd);
    const [dx, dz] = faceDir(face);
    const A = facePoint(face, hw, hd, 0, 0);
    const B = facePoint(face, hw, hd, len, 0);
    const dir = f.d(dx, 0, dz);
    quad(g, [f.p(A[0], -found, A[1]), f.p(B[0], -found, B[1]), f.p(B[0], pl, B[1]), f.p(A[0], pl, A[1])], dir, ex(s.base, KIND.stone));
    const n = len < 1.8 ? 0 : Math.max(1, Math.round(len / s.bay));
    const win = face === s.front && s.winFront !== undefined ? s.winFront : s.win;
    if (!n || win === WIN.none) {
      quad(
        g,
        [f.p(A[0], pl, A[1]), f.p(B[0], pl, B[1]), f.p(B[0], eave, B[1]), f.p(A[0], eave, A[1])],
        dir,
        [plainWall(s.wall, 0, 0), plainWall(s.wall, len, 0), plainWall(s.wall, len, H), plainWall(s.wall, 0, H)],
      );
      continue;
    }
    const U = n * s.bay;
    const w: [number, number, number, number] = [s.bay, s.floorH, win, s.seed + face * 0.37];
    quad(
      g,
      [f.p(A[0], pl, A[1]), f.p(B[0], pl, B[1]), f.p(B[0], eave, B[1]), f.p(A[0], eave, A[1])],
      dir,
      [wallEx(s.wall, 0, 0, w), wallEx(s.wall, U, 0, w), wallEx(s.wall, U, H, w), wallEx(s.wall, 0, H, w)],
    );
  }
  if (s.cornice !== false) fbox(g, f, 0, eave - 0.24, 0, 2 * hw + 0.3, 0.24, 2 * hd + 0.3, trimE, true);

  const longZ = hd > hw;
  const a = Math.max(hw, hd);
  const b = Math.min(hw, hd);
  // 屋脊坐标系：X 沿屋脊，Z 垂直屋脊
  const R = (x: number, y: number, z: number): V3 => (longZ ? f.p(z, y, x) : f.p(x, y, z));
  const Rd = (x: number, y: number, z: number): V3 => (longZ ? f.d(z, y, x) : f.d(x, y, z));
  const e = ex(s.tile, KIND.roof);
  const o = s.overhang;
  const rise = s.rise > 0 ? s.rise : s.roof === 'pyramid' ? b * 0.95 : b * 0.6;
  const yE = eave - 0.08;
  const yR = eave + rise;
  let top = yR;
  if (s.roof === 'hip' || s.roof === 'wudian') {
    const rl = Math.max(0, a - b * (s.roof === 'wudian' ? 1 : 0.9));
    roofRing(g, ring8(a + o, b + o, yE, s.upturn, R), ringRidge(rl, yR, R), e, s.curve, 0.16, trimE);
    if (s.ridge) rbox(g, R, Rd, -rl - 0.3, rl + 0.3, yR - 0.08, yR + 0.3, -0.16, 0.16, tint(s.ridgeColor ?? s.tile, 0.8));
  } else if (s.roof === 'gable' || s.roof === 'hard-gable') {
    const og = s.roof === 'gable' ? o * 0.7 : 0;
    const outer = [R(a + og, yE, b + o), R(-(a + og), yE, b + o), R(-(a + og), yE, -(b + o)), R(a + og, yE, -(b + o))];
    const inner = [R(a + og, yR, 0), R(-(a + og), yR, 0), R(-(a + og), yR, 0), R(a + og, yR, 0)];
    roofRing(g, outer, inner, e, s.curve, 0.16, trimE);
    // 屋面在山墙处的标高（按直坡估算，略低于凹曲屋面）
    const yb = yE + (rise * o) / (b + o) - 0.06;
    for (const sg of [1, -1]) {
      const X = sg * a;
      if (s.roof === 'gable') {
        tri(g, [R(X, yb, -b), R(X, yb, b), R(X, yR - 0.06, 0)], Rd(sg, 0, 0), plainWall(s.wall, 0, H));
      } else {
        // 封火山墙：山墙高出屋面，墙帽覆瓦
        const lift = 0.3;
        quad(g, [R(X, yb - 0.1, -b), R(X, yb - 0.1, b), R(X, yb + lift, b), R(X, yb + lift, -b)], Rd(sg, 0, 0), plainWall(s.wall, 0, H));
        tri(g, [R(X, yb + lift, -b), R(X, yb + lift, b), R(X, yR + lift, 0)], Rd(sg, 0, 0), plainWall(s.wall, 0, H));
        const t = 0.34;
        for (const z of [1, -1]) quad(g, [R(X - t / 2, yb + lift, z * b), R(X + t / 2, yb + lift, z * b), R(X + t / 2, yR + lift, 0), R(X - t / 2, yR + lift, 0)], [0, 1, 0], e);
      }
    }
    if (s.ridge) rbox(g, R, Rd, -a - og, a + og, yR - 0.08, yR + 0.28, -0.15, 0.15, tint(s.ridgeColor ?? s.tile, 0.8));
    top = yR + (s.roof === 'hard-gable' ? 0.3 : 0);
  } else if (s.roof === 'xieshan') {
    const ib = Math.min(b * 0.5, a - 0.05);
    const y1 = eave + rise * 0.42;
    roofRing(g, ring8(a + o, b + o, yE, s.upturn, R), ringRect(a - ib, b - ib, y1, R), e, s.curve, 0.16, trimE);
    const og = 0.35;
    const a2 = a - ib + og;
    const b2 = b - ib;
    const uo = [R(a2, y1 - 0.03, b2), R(-a2, y1 - 0.03, b2), R(-a2, y1 - 0.03, -b2), R(a2, y1 - 0.03, -b2)];
    const ui = [R(a2, yR, 0), R(-a2, yR, 0), R(-a2, yR, 0), R(a2, yR, 0)];
    roofRing(g, uo, ui, e, 0.46, 0.14, trimE);
    for (const sg of [1, -1]) tri(g, [R(sg * (a - ib), y1 - 0.06, -b2), R(sg * (a - ib), y1 - 0.06, b2), R(sg * (a - ib), yR - 0.06, 0)], Rd(sg, 0, 0), trimE);
    if (s.ridge) rbox(g, R, Rd, -a2, a2, yR - 0.08, yR + 0.3, -0.16, 0.16, tint(s.ridgeColor ?? s.tile, 0.8));
  } else if (s.roof === 'pyramid') {
    // 攒尖顶：四面坡收于一点，檐角起翘，顶部宝顶
    const apex = R(0, yR, 0);
    roofRing(g, ring8(a + o, b + o, yE, s.upturn, R), [apex, apex, apex, apex, apex, apex, apex, apex], e, s.curve, 0.16, trimE);
    g.prism(f.cx, f.y + yR - 0.2, f.cz, 0.2, 0.05, f.y + yR + 0.7, 6, 0, ex(s.ridgeColor ?? [0.85, 0.66, 0.25], KIND.trim, 0.3), false);
    top = yR + 0.7;
  } else if (s.roof === 'flat') {
    fbox(g, f, 0, eave, 0, 2 * hw, 0.06, 2 * hd, ex(P.flat, KIND.trim));
    const ph = s.parapet ?? 0.95;
    const t = 0.26;
    fbox(g, f, 0, eave, -hd + t / 2, 2 * hw, ph, t, trimE);
    fbox(g, f, 0, eave, hd - t / 2, 2 * hw, ph, t, trimE);
    fbox(g, f, -hw + t / 2, eave, 0, t, ph, 2 * hd - 2 * t, trimE);
    fbox(g, f, hw - t / 2, eave, 0, t, ph, 2 * hd - 2 * t, trimE);
    top = eave + ph;
  } else {
    top = eave;
  }
  return { eave, top };
}

/** 屋脊坐标系里的盒子（X 沿屋脊）。 */
function rbox(g: Geo, R: (x: number, y: number, z: number) => V3, Rd: (x: number, y: number, z: number) => V3, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB): void {
  const e = ex(color, KIND.roof);
  quad(g, [R(x0, y1, z0), R(x0, y1, z1), R(x1, y1, z1), R(x1, y1, z0)], [0, 1, 0], e);
  quad(g, [R(x0, y0, z1), R(x1, y0, z1), R(x1, y1, z1), R(x0, y1, z1)], Rd(0, 0, 1), e);
  quad(g, [R(x1, y0, z0), R(x0, y0, z0), R(x0, y1, z0), R(x1, y1, z0)], Rd(0, 0, -1), e);
  quad(g, [R(x1, y0, z1), R(x1, y0, z0), R(x1, y1, z0), R(x1, y1, z1)], Rd(1, 0, 0), e);
  quad(g, [R(x0, y0, z0), R(x0, y0, z1), R(x0, y1, z1), R(x0, y1, z0)], Rd(-1, 0, 0), e);
}

/** 老虎窗：开在朝 ±z 的坡面上，(x, y, z) 为窗前脸底边中点。 */
export function dormer(g: Geo, f: Frame, x: number, y: number, z: number, sz: number, s: BlockStyle, w = 1.3): void {
  const d = 1.3;
  const h = 1.05;
  const rise = 0.5;
  const zf = z;
  const zb = z - sz * d;
  const win: [number, number, number, number] = [w, h / 0.75, WIN.square, s.seed + 0.71];
  quad(
    g,
    [f.p(x - w / 2, y, zf), f.p(x + w / 2, y, zf), f.p(x + w / 2, y + h, zf), f.p(x - w / 2, y + h, zf)],
    f.d(0, 0, sz),
    [wallEx(s.wall, 0, 0, win), wallEx(s.wall, w, 0, win), wallEx(s.wall, w, h, win), wallEx(s.wall, 0, h, win)],
  );
  const e = plainWall(s.wall, 0, 2);
  for (const sx of [1, -1]) quad(g, [f.p(x + (sx * w) / 2, y, zf), f.p(x + (sx * w) / 2, y, zb), f.p(x + (sx * w) / 2, y + h, zb), f.p(x + (sx * w) / 2, y + h, zf)], f.d(sx, 0, 0), e);
  const t = ex(s.tile, KIND.roof);
  const o = 0.18;
  for (const sx of [1, -1]) {
    quad(
      g,
      [f.p(x + sx * (w / 2 + o), y + h - 0.06, zf + sz * o), f.p(x + sx * (w / 2 + o), y + h - 0.06, zb), f.p(x, y + h + rise, zb), f.p(x, y + h + rise, zf + sz * o)],
      [0, 1, 0],
      t,
    );
  }
  tri(g, [f.p(x - w / 2, y + h, zf), f.p(x + w / 2, y + h, zf), f.p(x, y + h + rise - 0.04, zf)], f.d(0, 0, sz), plainWall(s.wall, 0, 2));
}

export function chimney(g: Geo, f: Frame, x: number, y: number, z: number, h: number, s: BlockStyle): void {
  fbox(g, f, x, y, z, 0.7, h, 0.7, ex(s.trim, KIND.trim));
  fbox(g, f, x, y + h, z, 0.9, 0.16, 0.9, ex(tint(s.tile, 0.9), KIND.trim));
}

/** 门廊：开在指定立面上。at 为沿立面的中心位置（米），w 为宽度，depth 为进深。 */
export function porch(g: Geo, f: Frame, face: number, hw: number, hd: number, s: BlockStyle, at: number, w: number, depth = 1.6): void {
  const [dx, dz] = faceDir(face);
  const Pt = (u: number, y: number, d: number): V3 => {
    const [x, z] = facePoint(face, hw, hd, u, d);
    return f.p(x, y, z);
  };
  const y0 = s.plinth;
  const top = y0 + s.floorH * 0.92;
  const box = (u0: number, u1: number, ya: number, yb: number, d0: number, d1: number, e: Extras, bottom = true): void => {
    quad(g, [Pt(u0, yb, d0), Pt(u0, yb, d1), Pt(u1, yb, d1), Pt(u1, yb, d0)], [0, 1, 0], e);
    if (bottom) quad(g, [Pt(u0, ya, d0), Pt(u1, ya, d0), Pt(u1, ya, d1), Pt(u0, ya, d1)], [0, -1, 0], e);
    quad(g, [Pt(u0, ya, d1), Pt(u1, ya, d1), Pt(u1, yb, d1), Pt(u0, yb, d1)], f.d(dx, 0, dz), e);
    quad(g, [Pt(u0, ya, d0), Pt(u0, ya, d1), Pt(u0, yb, d1), Pt(u0, yb, d0)], f.d(-dz, 0, dx), e);
    quad(g, [Pt(u1, ya, d1), Pt(u1, ya, d0), Pt(u1, yb, d0), Pt(u1, yb, d1)], f.d(dz, 0, -dx), e);
  };
  box(at - w / 2, at + w / 2, y0 - 0.3, y0 + 0.12, 0, depth, ex(s.base, KIND.stone), false);
  const colE = ex(s.column ?? s.trim, KIND.trim);
  for (const u of [at - w / 2 + 0.25, at + w / 2 - 0.25]) {
    const [x, z] = facePoint(face, hw, hd, u, depth - 0.25);
    const c = f.p(x, 0, z);
    g.prism(c[0], f.y + y0 + 0.12, c[2], 0.2, 0.17, f.y + top, 6, 0, colE, false);
  }
  box(at - w / 2 - 0.2, at + w / 2 + 0.2, top, top + 0.3, 0, depth + 0.2, ex(s.trim, KIND.trim));
  // 门洞
  const dw = Math.min(1.5, w * 0.5);
  quad(g, [Pt(at - dw / 2, y0 + 0.12, 0.04), Pt(at + dw / 2, y0 + 0.12, 0.04), Pt(at + dw / 2, y0 + s.floorH * 0.72, 0.04), Pt(at - dw / 2, y0 + s.floorH * 0.72, 0.04)], f.d(dx, 0, dz), ex(P.wood, KIND.glass, 0.35));
}

/** 阳台：楼板 + 三面栏杆。 */
export function balcony(g: Geo, f: Frame, face: number, hw: number, hd: number, at: number, w: number, y: number, depth = 1.1, rail: RGB = P.iron): void {
  const [dx, dz] = faceDir(face);
  const Pt = (u: number, yy: number, d: number): V3 => {
    const [x, z] = facePoint(face, hw, hd, u, d);
    return f.p(x, yy, z);
  };
  const u0 = at - w / 2;
  const u1 = at + w / 2;
  const slab = ex(P.stone, KIND.trim);
  quad(g, [Pt(u0, y, 0), Pt(u0, y, depth), Pt(u1, y, depth), Pt(u1, y, 0)], [0, 1, 0], slab);
  quad(g, [Pt(u0, y - 0.16, 0), Pt(u1, y - 0.16, 0), Pt(u1, y - 0.16, depth), Pt(u0, y - 0.16, depth)], [0, -1, 0], slab);
  quad(g, [Pt(u0, y - 0.16, depth), Pt(u1, y - 0.16, depth), Pt(u1, y, depth), Pt(u0, y, depth)], f.d(dx, 0, dz), slab);
  const r = ex(rail, KIND.trim);
  const t = 0.05;
  const h = 0.92;
  quad(g, [Pt(u0, y, depth), Pt(u1, y, depth), Pt(u1, y + h, depth), Pt(u0, y + h, depth)], f.d(dx, 0, dz), r);
  quad(g, [Pt(u0, y, depth - t), Pt(u1, y, depth - t), Pt(u1, y + h, depth - t), Pt(u0, y + h, depth - t)], f.d(-dx, 0, -dz), r);
  quad(g, [Pt(u0, y + h, depth), Pt(u1, y + h, depth), Pt(u1, y + h, depth - t), Pt(u0, y + h, depth - t)], [0, 1, 0], r);
  for (const [u, sg] of [
    [u0, -1],
    [u1, 1],
  ] as [number, number][]) {
    quad(g, [Pt(u, y, 0), Pt(u, y, depth), Pt(u, y + h, depth), Pt(u, y + h, 0)], f.d(-dz * sg, 0, dx * sg), r);
    quad(g, [Pt(u - sg * t, y, 0), Pt(u - sg * t, y, depth), Pt(u - sg * t, y + h, depth), Pt(u - sg * t, y + h, 0)], f.d(dz * sg, 0, -dx * sg), r);
  }
}

/** 塔楼 / 亭阁：多边形塔身 + 攒尖顶。 */
export function turret(g: Geo, f: Frame, x: number, z: number, r: number, y0: number, h: number, sides: number, wall: RGB, tile: RGB, upturn = 0.5, rot = 0): void {
  const c = f.p(x, 0, z);
  const win: [number, number, number, number] = [(2 * r * Math.sin(Math.PI / sides)), h / Math.max(1, Math.round(h / 3.2)), WIN.tall, 0.31 + x * 0.13];
  const n = Math.max(1, Math.round(h / 3.2));
  for (let i = 0; i < sides; i++) {
    const a0 = rot + (i / sides) * Math.PI * 2;
    const a1 = rot + ((i + 1) / sides) * Math.PI * 2;
    const p0: V3 = [c[0] + Math.cos(a0) * r, 0, c[2] + Math.sin(a0) * r];
    const p1: V3 = [c[0] + Math.cos(a1) * r, 0, c[2] + Math.sin(a1) * r];
    const len = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
    const am = (a0 + a1) / 2;
    const dir: V3 = [Math.cos(am), 0, Math.sin(am)];
    const w: [number, number, number, number] = [len, h / n, WIN.tall, win[3] + i * 0.21];
    quad(
      g,
      [[p0[0], f.y + y0, p0[2]], [p1[0], f.y + y0, p1[2]], [p1[0], f.y + y0 + h, p1[2]], [p0[0], f.y + y0 + h, p0[2]]],
      dir,
      [wallEx(wall, 0, 0, w), wallEx(wall, len, 0, w), wallEx(wall, len, h, w), wallEx(wall, 0, h, w)],
    );
  }
  const outer: V3[] = [];
  const inner: V3[] = [];
  const ro = r + 0.45;
  const apex = f.y + y0 + h + r * 1.15;
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    outer.push([c[0] + Math.cos(a) * ro, f.y + y0 + h - 0.05 + upturn, c[2] + Math.sin(a) * ro]);
    inner.push([c[0], apex, c[2]]);
  }
  roofRing(g, outer, inner, ex(tile, KIND.roof), 0.36, 0.14, ex(tint(tile, 1.3), KIND.trim));
  g.prism(c[0], apex - 0.1, c[2], 0.16, 0.03, apex + 0.9, 6, 0, ex([0.85, 0.66, 0.25], KIND.trim, 0.4), false);
}

/**
 * 拱券柱廊：沿指定立面逐层外廊——楼板、圆柱、椭圆拱券与上层栏杆。
 * 墙身对应立面的窗格样式应设为 WIN.arcade（深色开间）。
 */
export function arcade(g: Geo, f: Frame, face: number, hw: number, hd: number, s: BlockStyle, depth = 1.7): void {
  const len = faceLen(face, hw, hd);
  const n = Math.max(2, Math.round(len / s.bay));
  const bw = len / n;
  const [dx, dz] = faceDir(face);
  const Pt = (u: number, y: number, d: number): V3 => {
    const [x, z] = facePoint(face, hw, hd, u, d);
    return f.p(x, y, z);
  };
  const out = f.d(dx, 0, dz);
  const colE = ex(s.column ?? s.trim, KIND.trim);
  const slabE = ex(s.trim, KIND.trim);
  const spandrel = plainWall(s.wall, 0, 2);
  const railE = ex(P.iron, KIND.trim);
  const yTop = s.plinth + s.storeys * s.floorH;
  for (let k = 0; k <= s.storeys; k++) {
    const y = s.plinth + k * s.floorH;
    const yb = k === 0 ? y - 0.5 : y - 0.2;
    quad(g, [Pt(-0.25, y, 0), Pt(-0.25, y, depth + 0.25), Pt(len + 0.25, y, depth + 0.25), Pt(len + 0.25, y, 0)], [0, 1, 0], slabE);
    quad(g, [Pt(-0.25, yb, 0), Pt(len + 0.25, yb, 0), Pt(len + 0.25, yb, depth + 0.25), Pt(-0.25, yb, depth + 0.25)], [0, -1, 0], slabE);
    quad(g, [Pt(-0.25, yb, depth + 0.25), Pt(len + 0.25, yb, depth + 0.25), Pt(len + 0.25, y, depth + 0.25), Pt(-0.25, y, depth + 0.25)], out, slabE);
    for (const [u, sg] of [
      [-0.25, -1],
      [len + 0.25, 1],
    ] as [number, number][]) {
      quad(g, [Pt(u, yb, 0), Pt(u, yb, depth + 0.25), Pt(u, y, depth + 0.25), Pt(u, y, 0)], f.d(-dz * sg, 0, dx * sg), slabE);
    }
  }
  for (let i = 0; i <= n; i++) {
    const [x, z] = facePoint(face, hw, hd, i * bw, depth);
    const c = f.p(x, 0, z);
    g.prism(c[0], f.y + s.plinth, c[2], 0.2, 0.17, f.y + yTop - 0.2, 6, 0, colE, false);
  }
  const SEG = 6;
  for (let k = 0; k < s.storeys; k++) {
    const y0 = s.plinth + k * s.floorH;
    const yBeam = y0 + s.floorH - 0.2;
    const rx = (bw - 0.4) / 2;
    const ry = Math.min(rx, s.floorH * 0.4 - 0.15);
    const ys = yBeam - ry - 0.18;
    for (let i = 0; i < n; i++) {
      const uc = (i + 0.5) * bw;
      for (let q = 0; q < SEG; q++) {
        const t0 = Math.PI * (q / SEG);
        const t1 = Math.PI * ((q + 1) / SEG);
        const u0 = uc - Math.cos(t0) * rx;
        const u1 = uc - Math.cos(t1) * rx;
        const ya = ys + Math.sin(t0) * ry;
        const yb2 = ys + Math.sin(t1) * ry;
        quad(g, [Pt(u0, ya, depth), Pt(u1, yb2, depth), Pt(u1, yBeam, depth), Pt(u0, yBeam, depth)], out, spandrel);
        quad(g, [Pt(u0, ya, depth - 0.22), Pt(u1, yb2, depth - 0.22), Pt(u1, yBeam, depth - 0.22), Pt(u0, yBeam, depth - 0.22)], f.d(-dx, 0, -dz), spandrel);
      }
      // 拱券下的券脸
      for (let q = 0; q < SEG; q++) {
        const t0 = Math.PI * (q / SEG);
        const t1 = Math.PI * ((q + 1) / SEG);
        const u0 = uc - Math.cos(t0) * rx;
        const u1 = uc - Math.cos(t1) * rx;
        quad(
          g,
          [Pt(u0, ys + Math.sin(t0) * ry, depth), Pt(u1, ys + Math.sin(t1) * ry, depth), Pt(u1, ys + Math.sin(t1) * ry, depth - 0.22), Pt(u0, ys + Math.sin(t0) * ry, depth - 0.22)],
          [0, -1, 0],
          slabE,
        );
      }
    }
    if (k > 0) {
      quad(g, [Pt(0, y0, depth + 0.05), Pt(len, y0, depth + 0.05), Pt(len, y0 + 0.9, depth + 0.05), Pt(0, y0 + 0.9, depth + 0.05)], out, railE);
      quad(g, [Pt(0, y0, depth - 0.02), Pt(len, y0, depth - 0.02), Pt(len, y0 + 0.9, depth - 0.02), Pt(0, y0 + 0.9, depth - 0.02)], f.d(-dx, 0, -dz), railE);
    }
  }
}

/**
 * 腰檐 / 重檐下檐：沿矩形墙身一圈出挑的坡檐（外圈四角起翘，内圈收在墙面上）。
 * y 为檐口标高（相对 f.y），rise 为檐面升高，o 为出挑。
 */
export function eaveSkirt(g: Geo, f: Frame, hw: number, hd: number, y: number, rise: number, o: number, upturn: number, curve: number, tile: RGB, trim: RGB): void {
  const R = (x: number, yy: number, z: number): V3 => f.p(x, yy, z);
  roofRing(g, ring8(hw + o, hd + o, y - 0.08, upturn, R), ringRect(hw, hd, y + rise, R), ex(tile, KIND.roof), curve, 0.16, ex(trim, KIND.trim));
}

export interface PavilionSpec {
  /** 边数（4 = 方亭，6 = 六角亭，8 = 八角亭）。 */
  sides: number;
  /** 柱圈半径（米）。 */
  r: number;
  /** 柱高（米）。 */
  colH: number;
  /** 屋顶起高（米）。 */
  rise: number;
  /** 台基高度（米）。 */
  baseH?: number;
  /** 基础埋深（米）。 */
  found?: number;
  col?: RGB;
  tile?: RGB;
  stone?: RGB;
  trim?: RGB;
  /** 柱间美人靠栏杆。 */
  rail?: boolean;
  /** 翼角起翘（米）。 */
  upturn?: number;
  /** 屋面出挑（米）。 */
  overhang?: number;
  /** 宝顶高度（米），0 表示不做。 */
  finial?: number;
  rot?: number;
}

/** 敞亭：多边形石台基 + 木柱 + 额枋 +（美人靠）+ 攒尖顶 + 宝顶。 */
export function openPavilion(g: Geo, f: Frame, o: PavilionSpec): void {
  const sides = o.sides;
  const r = o.r;
  const baseH = o.baseH ?? 0.6;
  const rot = o.rot ?? 0;
  const stone = o.stone ?? P.stone;
  const col = o.col ?? P.redWood;
  const tile = o.tile ?? P.tileDark;
  const trim = o.trim ?? tint(tile, 1.3);
  const up = o.upturn ?? 0.6;
  const ov = o.overhang ?? 0.9;
  const cx = f.cx;
  const cz = f.cz;
  const y0 = f.y + baseH;
  const y1 = y0 + o.colH;
  g.prism(cx, f.y - (o.found ?? 3), cz, r + 0.55, r + 0.55, y0, sides, rot, ex(stone, KIND.stone), true);
  const pt = (a: number, rad: number, y: number): V3 => [cx + Math.cos(a) * rad, y, cz + Math.sin(a) * rad];
  const colE = ex(col, KIND.trim);
  for (let i = 0; i < sides; i++) {
    const p = pt(rot + (i / sides) * Math.PI * 2, r, 0);
    g.prism(p[0], y0, p[2], 0.17, 0.15, y1, 6, 0, colE, false);
  }
  for (let i = 0; i < sides; i++) {
    const a0 = rot + (i / sides) * Math.PI * 2;
    const a1 = rot + ((i + 1) / sides) * Math.PI * 2;
    const am = (a0 + a1) / 2;
    const dir: V3 = [Math.cos(am), 0, Math.sin(am)];
    const back: V3 = [-dir[0], 0, -dir[2]];
    for (const [ya, yb] of [
      [y1 - 0.42, y1],
      ...(o.rail ? [[y0 + 0.32, y0 + 0.82]] : []),
    ] as [number, number][]) {
      quad(g, [pt(a0, r, ya), pt(a1, r, ya), pt(a1, r, yb), pt(a0, r, yb)], dir, colE);
      quad(g, [pt(a0, r, ya), pt(a1, r, ya), pt(a1, r, yb), pt(a0, r, yb)], back, colE);
    }
  }
  // 屋面：每边取角点（起翘）与边中点（不起翘）两圈点，收于宝顶
  const outer: V3[] = [];
  const inner: V3[] = [];
  const apex = y1 + o.rise;
  for (let i = 0; i < sides; i++) {
    const a0 = rot + (i / sides) * Math.PI * 2;
    const a1 = rot + ((i + 1) / sides) * Math.PI * 2;
    const rc = (r + ov) / Math.cos(Math.PI / sides);
    outer.push(pt(a0, rc, y1 - 0.05 + up));
    outer.push(pt((a0 + a1) / 2, r + ov, y1 - 0.05));
    inner.push([cx, apex, cz], [cx, apex, cz]);
  }
  roofRing(g, outer, inner, ex(tile, KIND.roof), 0.36, 0.14, ex(trim, KIND.trim));
  const fh = o.finial ?? 0.8;
  if (fh > 0) g.prism(cx, apex - 0.15, cz, 0.2, 0.05, apex + fh, 6, 0, ex([0.85, 0.66, 0.25], KIND.trim, 0.3), false);
}

export interface StonePagodaSpec {
  /** 级数。 */
  tiers: number;
  /** 底层塔身半径（米）。 */
  r0: number;
  /** 每级高度（米）。 */
  tierH: number;
  /** 台座高度（米）。 */
  baseH: number;
  /** 每级收分比例。 */
  taper?: number;
  stone?: RGB;
}

/** 密檐式石塔（八角）：高台座 + 逐级收分的塔身与石雕出檐 + 相轮塔刹。 */
export function stonePagoda(g: Geo, f: Frame, x: number, z: number, o: StonePagodaSpec): void {
  const c = f.p(x, 0, z);
  const stone = o.stone ?? P.stone;
  const e = ex(stone, KIND.stone);
  const eL = ex(tint(stone, 1.12), KIND.stone);
  const taper = o.taper ?? 0.93;
  g.prism(c[0], f.y - 3, c[2], o.r0 + 0.9, o.r0 + 0.9, f.y + o.baseH, 8, 0, e, true);
  let y = f.y + o.baseH;
  let r = o.r0;
  for (let i = 0; i < o.tiers; i++) {
    const h = o.tierH * (i === 0 ? 1.5 : 1);
    g.prism(c[0], y, c[2], r, r * 0.97, y + h, 8, 0, e, false);
    const outer: V3[] = [];
    const inner: V3[] = [];
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const corner = k % 2 === 0;
      const ro = corner ? (r + 0.42) / Math.cos(Math.PI / 8) : r + 0.42;
      outer.push([c[0] + Math.cos(a) * ro, y + h + (corner ? 0.14 : 0), c[2] + Math.sin(a) * ro]);
      inner.push([c[0] + Math.cos(a) * (r * 0.9), y + h + 0.36, c[2] + Math.sin(a) * (r * 0.9)]);
    }
    roofRing(g, outer, inner, eL, 0.4, 0.1, e);
    y += h + 0.3;
    r *= taper;
  }
  g.prism(c[0], y - 0.1, c[2], r * 0.85, r * 0.3, y + 0.5, 8, 0, eL, true);
  for (let k = 0; k < 4; k++) {
    const rr = 0.24 - k * 0.035;
    g.prism(c[0], y + 0.5 + k * 0.28, c[2], rr, rr, y + 0.66 + k * 0.28, 8, 0, eL, true);
  }
  g.prism(c[0], y + 1.62, c[2], 0.1, 0.02, y + 2.3, 6, 0, eL, false);
}
