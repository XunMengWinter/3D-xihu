import { Geo } from '../geo';
import type { V3 } from '../geo';

export type RGB = [number, number, number];

export const C = {
  stone: [0.5, 0.485, 0.455] as RGB,
  stoneLight: [0.62, 0.6, 0.565] as RGB,
  stoneDark: [0.33, 0.32, 0.3] as RGB,
  red: [0.44, 0.11, 0.08] as RGB,
  redDark: [0.31, 0.09, 0.07] as RGB,
  yellow: [0.74, 0.53, 0.2] as RGB,
  white: [0.84, 0.83, 0.8] as RGB,
  tile: [0.17, 0.18, 0.19] as RGB,
  tileGreen: [0.13, 0.22, 0.18] as RGB,
  bronze: [0.2, 0.24, 0.2] as RGB,
  gold: [0.95, 0.72, 0.26] as RGB,
  wood: [0.24, 0.15, 0.09] as RGB,
  dark: [0.09, 0.08, 0.07] as RGB,
  brick: [0.56, 0.4, 0.32] as RGB,
  brickDark: [0.4, 0.29, 0.24] as RGB,
  leaf: [0.15, 0.34, 0.13] as RGB,
  blossom: [0.92, 0.6, 0.7] as RGB,
};

const ex = (color: RGB, glow = 0) => ({ color, aGlow: glow });

function rawNormal(p0: V3, p1: V3, p3: V3): V3 {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p3[0] - p0[0];
  const vy = p3[1] - p0[1];
  const vz = p3[2] - p0[2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

function upNormal(p0: V3, p1: V3, p3: V3): V3 {
  const n = rawNormal(p0, p1, p3);
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  const s = n[1] < 0 ? -1 / l : 1 / l;
  return [n[0] * s, n[1] * s, n[2] * s];
}

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** 四边形，按给定方向决定朝向。 */
export function facingQuad(g: Geo, p0: V3, p1: V3, p2: V3, p3: V3, dir: V3, e: { color: RGB; aGlow: number }): void {
  if (dot(rawNormal(p0, p1, p3), dir) >= 0) g.quadFlat(p0, p1, p2, p3, e);
  else g.quadFlat(p0, p3, p2, p1, e);
}

export function facingTri(g: Geo, p0: V3, p1: V3, p2: V3, dir: V3, e: { color: RGB; aGlow: number }): void {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0];
  const vy = p2[1] - p0[1];
  const vz = p2[2] - p0[2];
  const d = (uy * vz - uz * vy) * dir[0] + (uz * vx - ux * vz) * dir[1] + (ux * vy - uy * vx) * dir[2];
  if (d >= 0) g.triFlat(p0, p1, p2, e);
  else g.triFlat(p0, p2, p1, e);
}

export function sphere(g: Geo, cx: number, cy: number, cz: number, r: number, color: RGB, glow = 0, seg = 8, rings = 5): void {
  const e = ex(color, glow);
  const p = (u: number, v: number): V3 => [cx + r * Math.sin(v) * Math.cos(u), cy + r * Math.cos(v), cz + r * Math.sin(v) * Math.sin(u)];
  for (let j = 0; j < rings; j++) {
    const v0 = (j / rings) * Math.PI;
    const v1 = ((j + 1) / rings) * Math.PI;
    const vm = (v0 + v1) / 2;
    for (let i = 0; i < seg; i++) {
      const u0 = (i / seg) * Math.PI * 2;
      const u1 = ((i + 1) / seg) * Math.PI * 2;
      const um = (u0 + u1) / 2;
      const dir: V3 = [Math.sin(vm) * Math.cos(um), Math.cos(vm), Math.sin(vm) * Math.sin(um)];
      const a = p(u0, v0);
      const b = p(u1, v0);
      const c = p(u1, v1);
      const d = p(u0, v1);
      if (j === 0) facingTri(g, a, c, d, dir, e);
      else if (j === rings - 1) facingTri(g, a, b, d, dir, e);
      else facingQuad(g, a, b, c, d, dir, e);
    }
  }
}

export interface RoofOpts {
  /** 凹曲程度：0.5 为直线坡面，越小越凹 */
  curve?: number;
  fascia?: number;
  fasciaColor?: RGB;
  glow?: number;
}

/** 两圈同点数的环之间的屋面（凹曲坡面 + 檐口封板）。 */
export function roofBetween(g: Geo, outer: V3[], inner: V3[], color: RGB, opts: RoofOpts = {}): void {
  const N = outer.length;
  const k = opts.curve ?? 0.34;
  const e = ex(color, opts.glow ?? 0);
  let ccx = 0;
  let ccz = 0;
  for (const p of inner) {
    ccx += p[0] / N;
    ccz += p[2] / N;
  }
  const f = opts.fascia ?? 0.16;
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const A = outer[i];
    const B = outer[j];
    const Cc = inner[j];
    const D = inner[i];
    const MA: V3 = [A[0] + (D[0] - A[0]) * 0.5, A[1] + (D[1] - A[1]) * k, A[2] + (D[2] - A[2]) * 0.5];
    const MB: V3 = [B[0] + (Cc[0] - B[0]) * 0.5, B[1] + (Cc[1] - B[1]) * k, B[2] + (Cc[2] - B[2]) * 0.5];
    const n1 = upNormal(A, B, MA);
    const n2 = upNormal(MA, MB, D);
    let nm: V3 = [n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]];
    const l = Math.hypot(nm[0], nm[1], nm[2]) || 1;
    nm = [nm[0] / l, nm[1] / l, nm[2] / l];
    const flip = rawNormal(A, B, MA)[1] < 0;
    const a = g.v(A[0], A[1], A[2], n1[0], n1[1], n1[2], e);
    const b = g.v(B[0], B[1], B[2], n1[0], n1[1], n1[2], e);
    const mb = g.v(MB[0], MB[1], MB[2], nm[0], nm[1], nm[2], e);
    const ma = g.v(MA[0], MA[1], MA[2], nm[0], nm[1], nm[2], e);
    const c = g.v(Cc[0], Cc[1], Cc[2], n2[0], n2[1], n2[2], e);
    const d = g.v(D[0], D[1], D[2], n2[0], n2[1], n2[2], e);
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
    if (f > 0) {
      const dir: V3 = [(A[0] + B[0]) / 2 - ccx, 0, (A[2] + B[2]) / 2 - ccz];
      facingQuad(g, [A[0], A[1] - f, A[2]], [B[0], B[1] - f, B[2]], B, A, dir, ex(opts.fasciaColor ?? color, (opts.glow ?? 0) * 0.6));
    }
  }
}

/** 正多边形攒尖/腰檐屋面。rIn≈0 时为攒尖顶。 */
export function polyRoof(g: Geo, cx: number, cz: number, rOut: number, rIn: number, yOut: number, yIn: number, sides: number, rot: number, color: RGB, upturn = 0, opts: RoofOpts = {}): void {
  const outer: V3[] = [];
  const inner: V3[] = [];
  const cosH = Math.cos(Math.PI / sides);
  const ro = rOut + upturn * 0.35;
  for (let i = 0; i < sides; i++) {
    const a0 = rot + (i / sides) * Math.PI * 2;
    const a1 = rot + ((i + 1) / sides) * Math.PI * 2;
    const am = (a0 + a1) / 2;
    outer.push([cx + Math.cos(a0) * ro, yOut + upturn, cz + Math.sin(a0) * ro]);
    outer.push([cx + Math.cos(am) * rOut * cosH, yOut, cz + Math.sin(am) * rOut * cosH]);
    if (rIn < 0.05) {
      inner.push([cx, yIn, cz], [cx, yIn, cz]);
    } else {
      inner.push([cx + Math.cos(a0) * rIn, yIn, cz + Math.sin(a0) * rIn]);
      inner.push([cx + Math.cos(am) * rIn * cosH, yIn, cz + Math.sin(am) * rIn * cosH]);
    }
  }
  roofBetween(g, outer, inner, color, opts);
}

export interface RectRoofOpts extends RoofOpts {
  overhang?: number;
  upturn?: number;
  gable?: boolean;
}

function rectRing(cx: number, cz: number, hw: number, hd: number, rot: number, y: number, upturn: number): V3[] {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const pts: [number, number, boolean][] = [
    [hw, hd, true],
    [0, hd, false],
    [-hw, hd, true],
    [-hw, 0, false],
    [-hw, -hd, true],
    [0, -hd, false],
    [hw, -hd, true],
    [hw, 0, false],
  ];
  return pts.map(([x, z, corner]) => [cx + x * c + z * s, y + (corner ? upturn : 0), cz - x * s + z * c] as V3);
}

/** 矩形屋顶：庑殿（hip）或悬山（gable）。 */
export function rectRoof(g: Geo, cx: number, cz: number, w: number, d: number, rot: number, yOut: number, rise: number, color: RGB, opts: RectRoofOpts = {}): void {
  const o = opts.overhang ?? 1.2;
  const outer = rectRing(cx, cz, w / 2 + o, d / 2 + o, rot, yOut, opts.upturn ?? 0.5);
  const rl = opts.gable ? w / 2 + o * 0.6 : Math.max(0.01, (w - d) / 2);
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const inner: V3[] = [
    [rl, 0],
    [0, 0],
    [-rl, 0],
    [-rl, 0],
    [-rl, 0],
    [0, 0],
    [rl, 0],
    [rl, 0],
  ].map(([x, z]) => [cx + x * c + z * s, yOut + rise, cz - x * s + z * c] as V3);
  roofBetween(g, outer, inner, color, opts);
}

/** 矩形腰檐（重檐建筑的下檐）。 */
export function rectSkirt(g: Geo, cx: number, cz: number, w: number, d: number, rot: number, yOut: number, rise: number, overhang: number, color: RGB, upturn = 0.5, glow = 0): void {
  const outer = rectRing(cx, cz, w / 2 + overhang, d / 2 + overhang, rot, yOut, upturn);
  const inner = rectRing(cx, cz, (w / 2) * 0.92, (d / 2) * 0.92, rot, yOut + rise, 0);
  roofBetween(g, outer, inner, color, { glow });
}

export function finial(g: Geo, y: number, h: number, r: number, glow = 0.6): void {
  g.prism(0, y - 0.1, 0, r * 0.6, r, y + h * 0.35, 6, 0, ex(C.gold, glow), false);
  g.prism(0, y + h * 0.35, 0, r, r * 0.15, y + h, 6, 0, ex(C.gold, glow), false);
}

export function spire(g: Geo, y: number, h: number, r: number, glow = 1): void {
  g.prism(0, y - 0.3, 0, r * 0.45, r * 0.16, y + h, 6, 0, ex(C.gold, glow), false);
  for (let k = 0; k < 5; k++) {
    const yy = y + h * (0.1 + 0.15 * k);
    const rr = r * (1 - 0.13 * k);
    g.prism(0, yy, 0, rr, rr, yy + h * 0.045, 8, 0, ex(C.gold, glow));
  }
  sphere(g, 0, y + h * 0.93, 0, r * 0.34, C.gold, glow, 6, 4);
}

export interface PagodaOpts {
  sides?: number;
  levels: number;
  r0: number;
  levelH: number;
  taper: number;
  eave: number;
  eaveRise: number;
  upturn: number;
  wall: RGB;
  roof: RGB;
  trim: RGB;
  baseH?: number;
  baseR?: number;
  balcony?: boolean;
  spireH?: number;
  glowWall?: number;
  glowRoof?: number;
  topGlow?: number;
}

/** 楼阁式塔：八角（或四角）多层塔身 + 腰檐 + 平座栏杆 + 塔刹。返回总高度。 */
export function pagoda(g: Geo, o: PagodaOpts): number {
  const sides = o.sides ?? 8;
  const rot = Math.PI / 2 - Math.PI / sides;
  const cosH = Math.cos(Math.PI / sides);
  const baseH = o.baseH ?? 0;
  const baseR = o.baseR ?? o.r0 * 1.5;
  let y = baseH;
  if (baseH > 0) {
    g.prism(0, -6, 0, baseR * 1.05, baseR, baseH, sides, rot, ex(C.stone), true);
    g.prism(0, baseH, 0, baseR * 0.95, baseR * 0.95, baseH + 0.45, sides, rot, ex(C.stoneLight), true);
    y += 0.45;
  }
  let r = o.r0;
  for (let L = 0; L < o.levels; L++) {
    const h = o.levelH * (1 - 0.035 * L);
    const last = L === o.levels - 1;
    const gw = o.glowWall ?? 0;
    g.prism(0, y, 0, r, r * 0.97, y + h, sides, rot, ex(o.wall, gw), false);
    // 门窗（夜间透光）
    for (let i = 0; i < sides; i++) {
      const a = rot + ((i + 0.5) / sides) * Math.PI * 2;
      const ap = r * cosH + 0.05;
      const px = Math.cos(a) * ap;
      const pz = Math.sin(a) * ap;
      const tx = -Math.sin(a) * r * 0.3;
      const tz = Math.cos(a) * r * 0.3;
      const y0 = y + h * (L === 0 ? 0.08 : 0.22);
      const y1 = y0 + h * (L === 0 ? 0.6 : 0.48);
      facingQuad(g, [px - tx, y0, pz - tz], [px + tx, y0, pz + tz], [px + tx, y1, pz + tz], [px - tx, y1, pz - tz], [Math.cos(a), 0, Math.sin(a)], ex([0.85, 0.62, 0.3], 0.75));
    }
    if (o.balcony && L > 0) {
      g.prism(0, y - 0.3, 0, r * 1.26, r * 1.26, y, sides, rot, ex(o.trim, gw * 0.3), true);
      for (let i = 0; i < sides; i++) {
        const a0 = rot + (i / sides) * Math.PI * 2;
        const a1 = rot + ((i + 1) / sides) * Math.PI * 2;
        const rr = r * 1.23;
        const am = (a0 + a1) / 2;
        facingQuad(g, [Math.cos(a0) * rr, y, Math.sin(a0) * rr], [Math.cos(a1) * rr, y, Math.sin(a1) * rr], [Math.cos(a1) * rr, y + 0.85, Math.sin(a1) * rr], [Math.cos(a0) * rr, y + 0.85, Math.sin(a0) * rr], [Math.cos(am), 0, Math.sin(am)], ex(o.trim, gw * 0.2));
      }
    }
    if (!last) {
      polyRoof(g, 0, 0, r + o.eave, r * 0.9, y + h - 0.1, y + h + o.eaveRise, sides, rot, o.roof, o.upturn, { glow: o.glowRoof ?? 0 });
      y += h + o.eaveRise * 0.8;
      r *= o.taper;
    } else {
      const apex = y + h + r * 0.75 + 1.2;
      polyRoof(g, 0, 0, r + o.eave * 0.9, 0, y + h - 0.1, apex, sides, rot, o.roof, o.upturn, { glow: o.glowRoof ?? 0 });
      const sh = o.spireH ?? 6;
      spire(g, apex, sh, Math.max(0.5, r * 0.24), o.topGlow ?? 1);
      return apex + sh;
    }
  }
  return y;
}

export interface BrickPagodaOpts {
  levels: number;
  r0: number;
  levelH: number;
  taper: number;
  brick: RGB;
  trim: RGB;
  baseH?: number;
  spireH?: number;
  glow?: number;
}

/** 砖塔：纤细的八角实心塔身，层间出窄檐。 */
export function brickPagoda(g: Geo, o: BrickPagodaOpts): number {
  const sides = 8;
  const rot = Math.PI / 2 - Math.PI / sides;
  const baseH = o.baseH ?? 1.2;
  g.prism(0, -5, 0, o.r0 * 1.9, o.r0 * 1.9, baseH, sides, rot, ex(C.stone), true);
  let y = baseH;
  let r = o.r0;
  const glow = o.glow ?? 0.25;
  for (let L = 0; L < o.levels; L++) {
    const h = o.levelH * (1 - 0.02 * L);
    const last = L === o.levels - 1;
    g.prism(0, y, 0, r, r * 0.96, y + h, sides, rot, ex(o.brick, glow), false);
    // 佛龛
    for (let i = 0; i < sides; i += 2) {
      const a = rot + ((i + 0.5) / sides) * Math.PI * 2;
      const ap = r * Math.cos(Math.PI / sides) + 0.04;
      const px = Math.cos(a) * ap;
      const pz = Math.sin(a) * ap;
      const tx = -Math.sin(a) * r * 0.22;
      const tz = Math.cos(a) * r * 0.22;
      facingQuad(g, [px - tx, y + h * 0.3, pz - tz], [px + tx, y + h * 0.3, pz + tz], [px + tx, y + h * 0.72, pz + tz], [px - tx, y + h * 0.72, pz - tz], [Math.cos(a), 0, Math.sin(a)], ex(C.dark, 0));
    }
    if (!last) {
      g.prism(0, y + h - 0.05, 0, r * 1.1, r * 1.1, y + h + 0.28, sides, rot, ex(o.trim, glow * 0.5), true);
      y += h + 0.28;
      r *= o.taper;
    } else {
      const apex = y + h + r * 1.3;
      g.prism(0, y + h, 0, r * 1.12, 0.02, apex, sides, rot, ex(o.trim, glow * 0.5), false);
      const sh = o.spireH ?? 5;
      spire(g, apex, sh, Math.max(0.35, r * 0.45), 0.5);
      return apex + sh;
    }
  }
  return y;
}

export interface PavilionOpts {
  sides: number;
  r: number;
  colH: number;
  rise: number;
  double?: boolean;
  col?: RGB;
  roof?: RGB;
  baseH?: number;
  rail?: boolean;
  glow?: number;
  upturn?: number;
}

/** 亭：台基 + 立柱 + 额枋 + 攒尖顶（可重檐）。 */
export function pavilion(g: Geo, o: PavilionOpts): void {
  const rot = Math.PI / 2 - Math.PI / o.sides;
  const bh = o.baseH ?? 0.6;
  const col = o.col ?? C.red;
  const roof = o.roof ?? C.tile;
  const glow = o.glow ?? 0.3;
  g.prism(0, -4, 0, o.r * 1.42, o.r * 1.42, bh, o.sides, rot, ex(C.stone), true);
  for (let i = 0; i < o.sides; i++) {
    const a0 = rot + (i / o.sides) * Math.PI * 2;
    const a1 = rot + ((i + 1) / o.sides) * Math.PI * 2;
    const x0 = Math.cos(a0) * o.r;
    const z0 = Math.sin(a0) * o.r;
    const x1 = Math.cos(a1) * o.r;
    const z1 = Math.sin(a1) * o.r;
    g.prism(x0, bh, z0, 0.2, 0.17, bh + o.colH, 6, 0, ex(col, glow), false);
    if (o.rail) {
      const am = (a0 + a1) / 2;
      const p0: V3 = [x0, bh + 0.12, z0];
      const p1: V3 = [x1, bh + 0.12, z1];
      const p2: V3 = [x1, bh + 0.72, z1];
      const p3: V3 = [x0, bh + 0.72, z0];
      facingQuad(g, p0, p1, p2, p3, [Math.cos(am), 0, Math.sin(am)], ex(C.wood, 0));
      facingQuad(g, p0, p1, p2, p3, [-Math.cos(am), 0, -Math.sin(am)], ex(C.wood, 0));
    }
  }
  g.prism(0, bh + o.colH - 0.45, 0, o.r * 1.03, o.r * 1.03, bh + o.colH, o.sides, rot, ex(C.wood, glow * 0.5), false);
  const y1 = bh + o.colH;
  const up = o.upturn ?? 0.7;
  if (o.double) {
    polyRoof(g, 0, 0, o.r * 1.55, o.r * 0.72, y1, y1 + o.rise * 0.42, o.sides, rot, roof, up, { glow });
    const y2 = y1 + o.rise * 0.42;
    g.prism(0, y2 - 0.1, 0, o.r * 0.72, o.r * 0.72, y2 + o.rise * 0.3, o.sides, rot, ex(col, glow), false);
    polyRoof(g, 0, 0, o.r * 1.12, 0, y2 + o.rise * 0.3, y2 + o.rise * 1.15, o.sides, rot, roof, up * 0.85, { glow });
    finial(g, y2 + o.rise * 1.15, 0.9, 0.28);
  } else {
    polyRoof(g, 0, 0, o.r * 1.5, 0, y1, y1 + o.rise, o.sides, rot, roof, up, { glow });
    finial(g, y1 + o.rise, 0.8, 0.25);
  }
}

export interface HallOpts {
  w: number;
  d: number;
  wallH: number;
  rise: number;
  baseH?: number;
  wall?: RGB;
  roof?: RGB;
  levels?: number;
  glow?: number;
  overhang?: number;
  upturn?: number;
  gable?: boolean;
  cols?: boolean;
  doors?: boolean;
}

/** 殿：台基 + 墙身 + 前檐柱 + 门窗 + 屋顶（可两层重檐）。正面朝 +z。 */
export function hall(g: Geo, o: HallOpts): void {
  const bh = o.baseH ?? 0.8;
  const wall = o.wall ?? C.white;
  const roof = o.roof ?? C.tile;
  const glow = o.glow ?? 0.15;
  const ov = o.overhang ?? 1.4;
  const up = o.upturn ?? 0.55;
  g.box(0, -5, 0, o.w + 2.6, bh + 5, o.d + 2.6, 0, ex(C.stone));
  let y = bh;
  if ((o.levels ?? 1) === 2) {
    const h1 = o.wallH * 0.55;
    g.box(0, y, 0, o.w, h1, o.d, 0, ex(wall, glow));
    rectSkirt(g, 0, 0, o.w, o.d, 0, y + h1 - 0.1, 0.9, ov, roof, up, glow);
    y += h1 + 0.7;
    g.box(0, y, 0, o.w * 0.88, o.wallH * 0.45, o.d * 0.88, 0, ex(wall, glow));
    y += o.wallH * 0.45;
    rectRoof(g, 0, 0, o.w * 0.88, o.d * 0.88, 0, y, o.rise, roof, { overhang: ov, upturn: up, gable: o.gable, glow });
  } else {
    g.box(0, y, 0, o.w, o.wallH, o.d, 0, ex(wall, glow));
    y += o.wallH;
    rectRoof(g, 0, 0, o.w, o.d, 0, y, o.rise, roof, { overhang: ov, upturn: up, gable: o.gable, glow });
  }
  const n = Math.max(2, Math.round(o.w / 3.6));
  for (let i = 0; i <= n; i++) {
    const x = -o.w / 2 + (i / n) * o.w;
    if (o.cols !== false) g.prism(x, bh, o.d / 2 + 0.75, 0.24, 0.2, bh + o.wallH * ((o.levels ?? 1) === 2 ? 0.55 : 1), 6, 0, ex(C.red, glow * 0.6), false);
    if (o.doors !== false && i < n) {
      const cx = x + o.w / n / 2;
      const dw = Math.min(1.1, (o.w / n) * 0.32);
      const z = o.d / 2 + 0.04;
      const y1 = bh + Math.min(2.9, o.wallH * 0.7);
      facingQuad(g, [cx - dw, bh + 0.05, z], [cx + dw, bh + 0.05, z], [cx + dw, y1, z], [cx - dw, y1, z], [0, 0, 1], ex(C.wood, 0.9));
    }
  }
}

/** 牌坊。 */
export function paifang(g: Geo, w: number, h: number, col: RGB, roof: RGB): void {
  const xs = [-w / 2, -w / 6, w / 6, w / 2];
  xs.forEach((x, i) => g.box(x, -3, 0, 0.55, h * (i === 1 || i === 2 ? 1 : 0.78) + 3, 0.55, 0, ex(col)));
  g.box(0, h * 0.62, 0, w / 3, 0.6, 0.4, 0, ex(col));
  g.box(0, h * 0.88, 0, w / 3 + 0.6, 0.5, 0.45, 0, ex(col));
  g.box(-w / 3, h * 0.5, 0, w / 3, 0.45, 0.4, 0, ex(col));
  g.box(w / 3, h * 0.5, 0, w / 3, 0.45, 0.4, 0, ex(col));
  g.box(0, h * 0.67, 0.26, w * 0.2, 0.9, 0.08, 0, ex(C.dark));
  g.box(0, h * 0.67, -0.26, w * 0.2, 0.9, 0.08, 0, ex(C.dark));
  rectRoof(g, 0, 0, w / 3 + 0.5, 1.0, 0, h + 0.25, 0.9, roof, { overhang: 0.7, upturn: 0.5 });
  rectRoof(g, -w / 3, 0, w / 3 - 0.2, 0.9, 0, h * 0.78 + 0.25, 0.7, roof, { overhang: 0.6, upturn: 0.45 });
  rectRoof(g, w / 3, 0, w / 3 - 0.2, 0.9, 0, h * 0.78 + 0.25, 0.7, roof, { overhang: 0.6, upturn: 0.45 });
}

/** 院墙段（带瓦顶）。 */
export function wallSeg(g: Geo, x0: number, z0: number, x1: number, z1: number, h: number, color: RGB, cap: RGB = C.tile, base = -6): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.1) return;
  const rot = Math.atan2(-dz, dx);
  g.box((x0 + x1) / 2, base, (z0 + z1) / 2, len, h - base, 0.5, rot, ex(color));
  g.box((x0 + x1) / 2, h, (z0 + z1) / 2, len + 0.1, 0.28, 0.95, rot, ex(cap));
}

/** 矩形院墙，正面（+z）中央留门洞。 */
export function wallRect(g: Geo, w: number, d: number, h: number, color: RGB, gap = 0, cap: RGB = C.tile): void {
  const hw = w / 2;
  const hd = d / 2;
  wallSeg(g, -hw, -hd, hw, -hd, h, color, cap);
  wallSeg(g, -hw, -hd, -hw, hd, h, color, cap);
  wallSeg(g, hw, -hd, hw, hd, h, color, cap);
  if (gap > 0) {
    wallSeg(g, -hw, hd, -gap / 2, hd, h, color, cap);
    wallSeg(g, gap / 2, hd, hw, hd, h, color, cap);
  } else wallSeg(g, -hw, hd, hw, hd, h, color, cap);
}

/** 三潭石塔。 */
export function stonePagoda(g: Geo, s = 1.4): void {
  g.prism(0, -1.2, 0, 0.78 * s, 0.78 * s, 0.25 * s, 8, 0, ex(C.stoneLight), true);
  g.prism(0, 0.25 * s, 0, 0.4 * s, 0.56 * s, 0.52 * s, 8, 0, ex(C.stone), false);
  sphere(g, 0, 1.1 * s, 0, 0.62 * s, C.stoneLight, 0, 8, 5);
  g.prism(0, 1.7 * s, 0, 0.5 * s, 0.64 * s, 1.86 * s, 8, 0, ex(C.stone), true);
  g.prism(0, 1.86 * s, 0, 0.56 * s, 0.12 * s, 2.38 * s, 8, 0, ex(C.stoneLight), false);
  g.prism(0, 2.38 * s, 0, 0.1 * s, 0.06 * s, 2.95 * s, 6, 0, ex(C.stoneLight), false);
}

/** 曲桥（平桥带栏杆）。 */
export function zigzag(g: Geo, pts: [number, number][], width: number, y: number, deck: RGB, rail: RGB): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[i + 1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const rot = Math.atan2(-dz, dx);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    g.box(cx, y - 0.4, cz, len + width * 0.5, 0.4, width, rot, ex(deck), true);
    const nx = -dz / len;
    const nz = dx / len;
    for (const sg of [1, -1]) g.box(cx + nx * sg * (width / 2 - 0.1), y, cz + nz * sg * (width / 2 - 0.1), len + 0.1, 0.55, 0.14, rot, ex(rail));
  }
}

function hash01(a: number, b: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 荷花叶盘（贴水六边形）。 */
export function lotus(g: Geo, cx: number, cz: number, radius: number, y: number, n: number, seed: number): void {
  for (let k = 0; k < n; k++) {
    const a = hash01(seed, k) * Math.PI * 2;
    const r = Math.sqrt(hash01(seed + 7, k)) * radius;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    const flower = hash01(seed + 31, k) < 0.09;
    const s = flower ? 0.3 : 0.45 + hash01(seed + 13, k) * 0.55;
    const t = hash01(seed + 19, k);
    const col: RGB = flower ? C.blossom : [C.leaf[0] * (0.8 + 0.5 * t), C.leaf[1] * (0.8 + 0.4 * t), C.leaf[2] * (0.8 + 0.4 * t)];
    const e = ex(col, 0);
    const rot = hash01(seed + 23, k) * 6.28;
    for (let i = 0; i < 6; i++) {
      const a0 = rot + (i / 6) * Math.PI * 2;
      const a1 = rot + ((i + 1) / 6) * Math.PI * 2;
      facingTri(g, [x, y + (flower ? 0.18 : 0.04), z], [x + Math.cos(a0) * s, y + 0.04, z + Math.sin(a0) * s], [x + Math.cos(a1) * s, y + 0.04, z + Math.sin(a1) * s], [0, 1, 0], e);
    }
  }
}

/** 碑。 */
export function stele(g: Geo, x: number, y: number, z: number, h = 2.2): void {
  g.box(x, y, z, 1.3, 0.35, 0.7, 0, ex(C.stone));
  g.box(x, y + 0.35, z, 0.95, h, 0.3, 0, ex(C.stoneDark));
}

/** 碑亭：亭内立碑。 */
export function stelePavilion(g: Geo, r = 2.8): void {
  pavilion(g, { sides: 4, r, colH: 3.2, rise: 2.4, glow: 0.3 });
  stele(g, 0, 0.6, 0, 1.9);
}
