import * as THREE from 'three';
import { HALF, W, LAYER_NO_REFLECT, clamp, smoothstep } from '../config';
import type { WorldData, Road, Bridge } from '../data/loader';
import type { HeightField } from './heightfield';
import { U } from './uniforms';
import { inject, GLSL_NOISE, createLitMaterial } from './materials';
import { Geo } from './geo';
import type { Extras, V3 } from './geo';

interface Sample {
  x: number;
  z: number;
  s: number;
  tx: number;
  tz: number;
}

/** 沿折线按最大步长重采样，并计算切向与累计里程。 */
function resample(pts: Float32Array, maxStep: number, s0 = 0): Sample[] {
  const n = pts.length / 2;
  const out: Sample[] = [];
  if (n < 2) return out;
  let s = s0;
  for (let i = 0; i < n - 1; i++) {
    const x0 = pts[i * 2];
    const z0 = pts[i * 2 + 1];
    const x1 = pts[i * 2 + 2];
    const z1 = pts[i * 2 + 3];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 1e-3) continue;
    const k = Math.max(1, Math.ceil(len / maxStep));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      out.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, s: s + len * t, tx: 0, tz: 0 });
    }
    s += len;
  }
  out.push({ x: pts[(n - 1) * 2], z: pts[(n - 1) * 2 + 1], s, tx: 0, tz: 0 });
  for (let i = 0; i < out.length; i++) {
    const a = out[Math.max(0, i - 1)];
    const b = out[Math.min(out.length - 1, i + 1)];
    const tx = b.x - a.x;
    const tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    out[i].tx = tx / l;
    out[i].tz = tz / l;
  }
  return out;
}

const P = (p: Sample, d: number, y: number): V3 => [p.x - p.tz * d, y, p.z + p.tx * d];

type StripMode = 'up' | 'down' | 'out+' | 'out-';

/** 两条偏移线之间的条带（i → i+1 段）。 */
function strip(g: Geo, S: Sample[], i: number, d0: number, y0a: number, y0b: number, d1: number, y1a: number, y1b: number, mode: StripMode, ex?: Extras): void {
  const a = S[i];
  const b = S[i + 1];
  if (mode === 'up') g.quadFlat(P(a, d0, y0a), P(a, d1, y1a), P(b, d1, y1b), P(b, d0, y0b), ex);
  else if (mode === 'down') g.quadFlat(P(a, d0, y0a), P(b, d0, y0b), P(b, d1, y1b), P(a, d1, y1a), ex);
  else if (mode === 'out+') g.quadFlat(P(a, d0, y0a), P(b, d0, y0b), P(b, d1, y1b), P(a, d1, y1a), ex);
  else g.quadFlat(P(a, d0, y0a), P(a, d1, y1a), P(b, d1, y1b), P(b, d0, y0b), ex);
}

/** 三顶点贴地/贴桥面道路带。ys 为各断面的路面高度（单值或 [右,中,左]）。 */
function ribbon(g: Geo, S: Sample[], half: number, ys: number[] | number[][], cls: number, kind: number): void {
  let prev = -1;
  for (let i = 0; i < S.length; i++) {
    const p = S[i];
    const y = ys[i];
    const yR = typeof y === 'number' ? y : y[0];
    const yC = typeof y === 'number' ? y : y[1];
    const yL = typeof y === 'number' ? y : y[2];
    const r = g.v(p.x + p.tz * half, yR, p.z - p.tx * half, 0, 1, 0, { aRoad: [-half, p.s, cls, kind], aHalf: half });
    const c = g.v(p.x, yC, p.z, 0, 1, 0, { aRoad: [0, p.s, cls, kind], aHalf: half });
    const l = g.v(p.x - p.tz * half, yL, p.z + p.tx * half, 0, 1, 0, { aRoad: [half, p.s, cls, kind], aHalf: half });
    if (prev >= 0) {
      g.tri(prev, prev + 1, c);
      g.tri(prev, c, r);
      g.tri(prev + 1, prev + 2, l);
      g.tri(prev + 1, l, c);
    }
    prev = r;
  }
}

function pointInRing(x: number, z: number, r: Float32Array): boolean {
  let inside = false;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2];
    const zi = r[i * 2 + 1];
    const xj = r[j * 2];
    const zj = r[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** 查询某点所在非湖泊水体的水位（用于跨江高架的桥面抬升）。 */
function makeWaterLookup(data: WorldData): (x: number, z: number) => number {
  const items = data.water
    .filter((w) => w.kind !== 2 && w.rings.length)
    .map((w) => {
      const r = w.rings[0];
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      for (let i = 0; i < r.length; i += 2) {
        x0 = Math.min(x0, r[i]);
        x1 = Math.max(x1, r[i]);
        z0 = Math.min(z0, r[i + 1]);
        z1 = Math.max(z1, r[i + 1]);
      }
      return { w, x0, x1, z0, z1 };
    });
  return (x, z) => {
    let best = -Infinity;
    for (const it of items) {
      if (x < it.x0 || x > it.x1 || z < it.z0 || z > it.z1) continue;
      if (pointInRing(x, z, it.w.rings[0]) && it.w.level > best) best = it.w.level;
    }
    return best;
  };
}

const ROAD_FRAG_PARS = /* glsl */ `
uniform float uSnow;
uniform float uWet;
uniform float uNight;
uniform sampler2D uLandcover;
varying vec4 vRoad;
varying float vHalf;
const float HALF_W = ${HALF.toFixed(1)};
const float SIZE_W = ${W.size.toFixed(1)};
${GLSL_NOISE}
`;

const ROAD_FRAG_MAIN = /* glsl */ `
{
  float u = vRoad.x;
  float s = vRoad.y;
  float cls = vRoad.z;
  float kind = vRoad.w;
  float dist = length(cameraPosition - vWPos);
  float lineFade = 1.0 - smoothstep(450.0, 1100.0, dist);
  float aa = fwidth(u) * 1.5 + 0.02;
  vec3 col;
  float sn = 0.0;
  if (kind < 0.5 || kind > 2.5) {
    col = mix(vec3(0.115, 0.12, 0.125), vec3(0.19, 0.19, 0.185), vnoise(vWPos.xz * 0.6));
    float line = 0.0;
    float yel = 0.0;
    if (cls < 2.5) {
      float c = 1.0 - smoothstep(0.1, 0.1 + aa, abs(u));
      float dash = step(0.45, fract(s / 15.0));
      line = c * (cls < 1.5 ? 1.0 : dash);
      yel = 1.0;
      float lu = abs(abs(u) - vHalf * 0.5);
      line = max(line, (1.0 - smoothstep(0.09, 0.09 + aa, lu)) * dash);
      float eu = abs(abs(u) - (vHalf - 0.55));
      line = max(line, 1.0 - smoothstep(0.09, 0.09 + aa, eu));
    } else if (cls < 3.5) {
      line = (1.0 - smoothstep(0.09, 0.09 + aa, abs(u))) * step(0.45, fract(s / 12.0));
      yel = 1.0;
    } else if (cls < 4.5) {
      line = (1.0 - smoothstep(0.08, 0.08 + aa, abs(u))) * step(0.5, fract(s / 10.0));
    }
    col = mix(col, mix(vec3(0.82), vec3(0.8, 0.66, 0.2), yel), line * lineFade * 0.85);
    sn = uSnow * 0.75;
  } else if (kind < 1.5) {
    vec2 q = vec2(u, s) / 1.1;
    vec2 f = abs(fract(q) - 0.5);
    float joint = smoothstep(0.43, 0.5, max(f.x, f.y)) * lineFade;
    col = mix(vec3(0.36, 0.345, 0.32), vec3(0.25, 0.24, 0.23), joint) * (0.85 + 0.3 * vnoise(vWPos.xz * 0.4));
    // 远处石板小径融入山体底色，避免在山坡上形成白色细线
    vec4 lcr = texture2D(uLandcover, (vWPos.xz + HALF_W) / SIZE_W);
    vec3 tcol = mix(vec3(0.11, 0.17, 0.06), vec3(0.065, 0.13, 0.045), lcr.r);
    tcol = mix(tcol, vec3(0.36, 0.36, 0.35), lcr.b * 0.88);
    col = mix(col, tcol, smoothstep(700.0, 2400.0, dist) * 0.82);
    sn = uSnow * 0.85;
  } else {
    col = vec3(0.44, 0.42, 0.39) * (0.85 + 0.3 * vnoise(vWPos.xz * 0.5));
    sn = uSnow * 0.8;
  }
  col = mix(col, vec3(0.8, 0.83, 0.87), sn);
  col *= 1.0 - uWet * 0.35;
  diffuseColor.rgb = col;
  roughnessFactor = mix(roughnessFactor, 0.28, uWet * 0.8);
  float urb = texture2D(uLandcover, (vWPos.xz + HALF_W) / SIZE_W).b;
  totalEmissiveRadiance += vec3(1.0, 0.7, 0.4) * uNight * (0.03 + 0.06 * urb);
}
`;

function createRoadMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  inject(
    m,
    {
      uniforms: { uSnow: U.uSnow, uWet: U.uWet, uNight: U.uNight, uLandcover: U.uLandcover },
      vertexPars: 'attribute vec4 aRoad;\nattribute float aHalf;\nvarying vec4 vRoad;\nvarying float vHalf;',
      vertexMain: 'vRoad = aRoad;\nvHalf = aHalf;',
      fragmentPars: ROAD_FRAG_PARS,
      fragmentRoughness: ROAD_FRAG_MAIN,
    },
    'road',
  );
  return m;
}

const LAMP_VERT = /* glsl */ `
uniform float uNight;
uniform float uTime;
uniform float uPx;
uniform float uFogD;
attribute float aSeed;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = max(1.0, -mv.z);
  gl_PointSize = clamp(2.6 * uPx / d, 1.5, 48.0);
  float fog = exp(-uFogD * uFogD * d * d);
  vA = uNight * fog * (0.88 + 0.12 * sin(aSeed * 40.0 + uTime * 3.0));
}
`;
const LAMP_FRAG = /* glsl */ `
varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = pow(max(0.0, 1.0 - r), 2.4);
  gl_FragColor = vec4(vec3(1.0, 0.76, 0.42) * a * vA * 1.8, 1.0);
}
`;

export interface RoadSystem {
  group: THREE.Group;
  /** 高架中心线采样点（x,z 交替），供建筑避让。 */
  elevatedPts: Float32Array;
  update(fogDensity: number, bufferHeight: number, fovDeg: number): void;
}

const STONE: [number, number, number] = [0.5, 0.485, 0.455];
const STONE_LIGHT: [number, number, number] = [0.6, 0.585, 0.55];
const CONCRETE: [number, number, number] = [0.52, 0.52, 0.52];
const POLE: [number, number, number] = [0.16, 0.17, 0.18];

type RGB3 = [number, number, number];

/** 沿折线截取里程区间 [d0, d1]（两端按需插值）。 */
function cutPts(pts: Float32Array, d0: number, d1: number): Float32Array {
  const n = pts.length / 2;
  const out: number[] = [];
  const push = (x: number, z: number): void => {
    const m = out.length;
    if (!m || Math.hypot(out[m - 2] - x, out[m - 1] - z) > 1e-3) out.push(x, z);
  };
  let acc = 0;
  for (let i = 0; i < n - 1; i++) {
    const ax = pts[i * 2];
    const az = pts[i * 2 + 1];
    const len = Math.hypot(pts[i * 2 + 2] - ax, pts[i * 2 + 3] - az);
    if (len > 1e-6 && acc + len >= d0 && acc <= d1) {
      const t0 = Math.max(0, (d0 - acc) / len);
      const t1 = Math.min(1, (d1 - acc) / len);
      push(ax + (pts[i * 2 + 2] - ax) * t0, az + (pts[i * 2 + 3] - az) * t0);
      push(ax + (pts[i * 2 + 2] - ax) * t1, az + (pts[i * 2 + 3] - az) * t1);
    }
    acc += len;
  }
  return new Float32Array(out);
}

function hash2(a: number, b: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 按给定朝向决定绕序的四边形 / 三角形。 */
function faceQuad(g: Geo, p0: V3, p1: V3, p2: V3, p3: V3, dir: V3, ex: Extras): void {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p3[0] - p0[0];
  const vy = p3[1] - p0[1];
  const vz = p3[2] - p0[2];
  const dot = (uy * vz - uz * vy) * dir[0] + (uz * vx - ux * vz) * dir[1] + (ux * vy - uy * vx) * dir[2];
  if (dot >= 0) g.quadFlat(p0, p1, p2, p3, ex);
  else g.quadFlat(p0, p3, p2, p1, ex);
}

function faceTri(g: Geo, p0: V3, p1: V3, p2: V3, dir: V3, ex: Extras): void {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0];
  const vy = p2[1] - p0[1];
  const vz = p2[2] - p0[2];
  const dot = (uy * vz - uz * vy) * dir[0] + (uz * vx - ux * vz) * dir[1] + (ux * vy - uy * vx) * dir[2];
  if (dot >= 0) g.triFlat(p0, p1, p2, ex);
  else g.triFlat(p0, p2, p1, ex);
}

interface StoneArchSpec {
  /** 单孔净跨（米）。 */
  span: number;
  /** 拱顶处桥面高出常水位（米）。 */
  crown: number;
  /** 栏杆形制：望柱栏杆 / 低矮石板护栏。 */
  rail: 'post' | 'slab';
}

/**
 * 白堤上的两座单孔石拱桥。形制依据实景照片与公开资料：
 * 断桥 1921 年重建为单孔石拱桥，宽 8.6 m、净跨 6.1 m，条石砌筑、沥青桥面、石望柱栏杆；
 * 锦带桥清康熙年间改为石拱桥，宽 8.6 m，两侧为低矮的手凿石板护栏。
 * 实景中条石侧墙从拱口向两端一直延伸到堤岸，OSM 也把这段引道标成桥（断桥 122 m、锦带桥 121 m），
 * 因此桥身按 OSM 桥位全长建模，拱口放在桥位中点（即地标坐标处）。
 */
const STONE_ARCH: Record<string, StoneArchSpec> = {
  断桥: { span: 6.1, crown: 3.4, rail: 'post' },
  锦带桥: { span: 6.6, crown: 3.65, rail: 'slab' },
};

export function createRoads(data: WorldData, hf: HeightField): RoadSystem {
  const group = new THREE.Group();
  group.name = 'roads';
  const widths = data.meta.roadClasses.map((c) => c[1]);
  const ground = new Geo({ aRoad: 4, aHalf: 1 });
  const decks = new Geo({ aRoad: 4, aHalf: 1 });
  const stone = new Geo({ color: 3 });
  const lampPos: number[] = [];
  const lampSeed: number[] = [];
  const elevPts: number[] = [];
  const waterAt = makeWaterLookup(data);
  const wl = data.meta.waterLevel;

  const addLamp = (x: number, y: number, z: number, poleBase: number, seed: number) => {
    if (lampPos.length >= 48000 * 3) return;
    lampPos.push(x, y, z);
    lampSeed.push(seed);
    stone.prism(x, poleBase, z, 0.1, 0.07, y, 3, seed * 6.28, { color: POLE }, false);
  };

  // ── 白堤单孔石拱桥（断桥、锦带桥）──
  // 相邻道路被桥头引道占用的起点 / 终点长度
  const trim = new Map<Road, [number, number]>();
  const buildStoneArch = (b: Bridge, spec: StoneArchSpec): void => {
    const A = b.pts[0];
    const B = b.pts[b.pts.length - 1];
    const wayLen = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (wayLen < 30) return;
    const roadHalf = widths[b.cls] / 2;
    /** 与相邻道路一致的路面高度。 */
    const level = (x: number, z: number, tx: number, tz: number): number =>
      Math.max(hf.heightAt(x, z), hf.heightAt(x - tz * roadHalf, z + tx * roadHalf), hf.heightAt(x + tz * roadHalf, z - tx * roadHalf)) + 0.14;
    const near = (r: Road, atEnd: boolean, x: number, z: number): boolean => {
      const i = atEnd ? r.pts.length - 2 : 0;
      return !r.bridge && r.cls === b.cls && Math.hypot(r.pts[i] - x, r.pts[i + 1] - z) < 2;
    };
    const adjStart = data.roads.find((r) => near(r, true, A[0], A[1])) ?? null;
    const adjEnd = data.roads.find((r) => near(r, false, B[0], B[1])) ?? null;
    const dir = (r: Road | null, atEnd: boolean, fx: number, fz: number): [number, number] => {
      if (r) {
        const i = atEnd ? r.pts.length / 2 - 2 : 0;
        const dx = r.pts[i * 2 + 2] - r.pts[i * 2];
        const dz = r.pts[i * 2 + 3] - r.pts[i * 2 + 1];
        const l = Math.hypot(dx, dz);
        if (l > 1e-3) return [dx / l, dz / l];
      }
      const l = Math.hypot(fx, fz) || 1;
      return [fx / l, fz / l];
    };
    const dS = dir(adjStart, true, A[0] - B[0], A[1] - B[1]);
    const dE = dir(adjEnd, false, B[0] - A[0], B[1] - A[1]);
    /** 沿引道方向找到陆地所需的延伸长度。 */
    const reach = (x: number, z: number, dx: number, dz: number): number => {
      for (let d = 0.5; d <= 14; d += 0.5) {
        const px = x + dx * d;
        const pz = z + dz * d;
        if (hf.sdfAt(px, pz) > 1 && hf.heightAt(px, pz) > wl + 0.25) return d;
      }
      return 0;
    };
    const extA = reach(A[0], A[1], -dS[0], -dS[1]);
    const extB = reach(B[0], B[1], dE[0], dE[1]);
    const addTrim = (r: Road, s: number, e: number): void => {
      const t = trim.get(r) ?? [0, 0];
      t[0] = Math.max(t[0], s);
      t[1] = Math.max(t[1], e);
      trim.set(r, t);
    };
    if (adjStart && extA > 0) addTrim(adjStart, 0, extA);
    if (adjEnd && extB > 0) addTrim(adjEnd, extB, 0);

    const line: number[] = [];
    if (extA > 0) line.push(A[0] - dS[0] * extA, A[1] - dS[1] * extA);
    line.push(A[0], A[1], B[0], B[1]);
    if (extB > 0) line.push(B[0] + dE[0] * extB, B[1] + dE[1] * extB);
    const S = resample(new Float32Array(line), 1);
    const n = S.length;
    if (n < 2) return;
    const L = S[n - 1].s;
    const sArch = extA + wayLen / 2;
    const at = (s: number): Sample => {
      const c = clamp(s, 0, L);
      let i = 0;
      while (i < n - 2 && S[i + 1].s < c) i++;
      const a = S[i];
      const b = S[i + 1];
      const t = clamp((c - a.s) / Math.max(1e-6, b.s - a.s), 0, 1);
      const tx = a.tx + (b.tx - a.tx) * t;
      const tz = a.tz + (b.tz - a.tz) * t;
      const l = Math.hypot(tx, tz) || 1;
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, s: c, tx: tx / l, tz: tz / l };
    };
    const P3 = (p: Sample, d: number, y: number): V3 => [p.x - p.tz * d, y, p.z + p.tx * d];
    const pA = at(0);
    const pB = at(L);
    const yA = level(pA.x, pA.z, pA.tx, pA.tz);
    const yB = level(pB.x, pB.z, pB.tx, pB.tz);
    const R = Math.max(sArch, L - sArch);
    const crownY = wl + spec.crown;
    const hump = crownY - (yA + ((yB - yA) * sArch) / L);
    const deckY = (s: number): number => yA + ((yB - yA) * s) / L + hump * (1 - smoothstep(0, R, Math.abs(s - sArch)));

    const half = 4.3;
    const baseW = 0.34;
    ribbon(decks, S, half - baseW, S.map((p) => deckY(p.s)), b.cls, 2);

    const found = wl - 1.6;
    const springY = wl - 0.5;
    const r = spec.span / 2;
    const ringT = 0.55;
    const intrados = (ds: number): number => springY + Math.sqrt(Math.max(0, r * r - ds * ds));
    const capH = 0.2;
    const capOut = 0.06;
    const wallTop = (s: number): number => deckY(s) - capH;
    const ch = 0.42;
    const bl = 1.3;
    const courses = Math.ceil((crownY - found) / ch) + 1;
    const WALL: RGB3 = [0.5, 0.44, 0.36];
    const WALL_LIGHT: RGB3 = [0.54, 0.49, 0.42];
    const CAP: RGB3 = [0.55, 0.52, 0.47];
    const RING: RGB3 = [0.58, 0.55, 0.5];
    const RAIL: RGB3 = [0.6, 0.57, 0.52];
    const DARK: RGB3 = [0.38, 0.35, 0.31];
    const blockColor = (k: number, j: number): RGB3 => {
      const m = (0.9 + 0.18 * hash2(k * 131 + 17, j)) * (found + k * ch < wl + 0.35 ? 0.78 : 1);
      const c = hash2(j * 7 + 3, k * 71 + 5) > 0.93 ? WALL_LIGHT : WALL;
      return [c[0] * m, c[1] * m, c[2] * m];
    };

    for (const sg of [1, -1]) {
      const nrm = (p: Sample): V3 => [-p.tz * sg, 0, p.tx * sg];
      // 条石侧墙：逐皮错缝砌筑，拱口内按拱腹线裁切
      for (let k = 0; k < courses; k++) {
        const y0 = found + k * ch;
        const y1 = y0 + ch;
        const shift = (k % 2) * bl * 0.5 + hash2(k, 7) * 0.25;
        for (let j = 0, s0 = -bl + shift; s0 < L; s0 += bl, j++) {
          const a0 = Math.max(0, s0);
          const a1 = Math.min(L, s0 + bl);
          if (a1 - a0 < 0.05) continue;
          const cuts = [a0];
          for (const c of [sArch - r, sArch + r]) if (c > a0 + 0.02 && c < a1 - 0.02) cuts.push(c);
          cuts.push(a1);
          const col = blockColor(k, j);
          for (let q = 0; q + 1 < cuts.length; q++) {
            const b0 = cuts[q];
            const b1 = cuts[q + 1];
            const inside = Math.abs((b0 + b1) / 2 - sArch) < r;
            const yb0 = inside ? Math.max(y0, intrados(b0 - sArch) + 0.22) : y0;
            const yb1 = inside ? Math.max(y0, intrados(b1 - sArch) + 0.22) : y0;
            const yt0 = Math.min(y1, wallTop(b0));
            const yt1 = Math.min(y1, wallTop(b1));
            const h0 = yt0 - yb0;
            const h1 = yt1 - yb1;
            if (h0 < 0.03 && h1 < 0.03) continue;
            const pa = at(b0);
            const pb = at(b1);
            const dir = nrm(pa);
            const ex = { color: col };
            if (h0 < 0.03) faceTri(stone, P3(pa, sg * half, yb0), P3(pb, sg * half, yb1), P3(pb, sg * half, yt1), dir, ex);
            else if (h1 < 0.03) faceTri(stone, P3(pa, sg * half, yb0), P3(pb, sg * half, yb1), P3(pa, sg * half, yt0), dir, ex);
            else faceQuad(stone, P3(pa, sg * half, yb0), P3(pb, sg * half, yb1), P3(pb, sg * half, yt1), P3(pa, sg * half, yt0), dir, ex);
          }
        }
      }
      // 压顶石
      for (let s0 = 0; s0 < L; s0 += bl) {
        const s1 = Math.min(L, s0 + bl);
        const pa = at(s0);
        const pb = at(s1);
        const ya = deckY(s0);
        const yb = deckY(s1);
        const dOut = sg * (half + capOut);
        const dIn = sg * (half - baseW);
        const ex = { color: CAP };
        faceQuad(stone, P3(pa, dOut, ya - capH), P3(pb, dOut, yb - capH), P3(pb, dOut, yb), P3(pa, dOut, ya), nrm(pa), ex);
        faceQuad(stone, P3(pa, dOut, ya), P3(pb, dOut, yb), P3(pb, dIn, yb), P3(pa, dIn, ya), [0, 1, 0], ex);
        faceQuad(stone, P3(pa, sg * half, ya - capH), P3(pb, sg * half, yb - capH), P3(pb, dOut, yb - capH), P3(pa, dOut, ya - capH), [0, -1, 0], ex);
      }
      // 拱券（贴面略凸出的条石）
      const N = 26;
      const dRing = sg * (half + 0.05);
      for (let i = 0; i < N; i++) {
        const t0 = (Math.PI * i) / N;
        const t1 = (Math.PI * (i + 1)) / N;
        const pa = at(sArch - Math.cos(t0) * r);
        const pb = at(sArch - Math.cos(t1) * r);
        const qa = at(sArch - Math.cos(t0) * (r + ringT));
        const qb = at(sArch - Math.cos(t1) * (r + ringT));
        const m = 0.9 + 0.18 * hash2(i, 91);
        const ex = { color: [RING[0] * m, RING[1] * m, RING[2] * m] as RGB3 };
        faceQuad(
          stone,
          P3(pa, dRing, springY + Math.sin(t0) * r),
          P3(pb, dRing, springY + Math.sin(t1) * r),
          P3(qb, dRing, springY + Math.sin(t1) * (r + ringT)),
          P3(qa, dRing, springY + Math.sin(t0) * (r + ringT)),
          nrm(pa),
          ex,
        );
      }
      // 栏杆
      const dC = sg * (half - baseW / 2);
      const spacing = spec.rail === 'post' ? 2.2 : 1.8;
      const nP = Math.max(2, Math.round((L - 1.2) / spacing));
      const postS: number[] = [];
      for (let i = 0; i <= nP; i++) postS.push(0.6 + ((L - 1.2) * i) / nP);
      const beam = (s0: number, s1: number, w: number, y0: number, y1: number, col: RGB3): void => {
        const pa = at(s0);
        const pb = at(s1);
        const ya = deckY(s0);
        const yb = deckY(s1);
        const dA = dC - w / 2;
        const dB = dC + w / 2;
        const ex = { color: col };
        const side = (d: number): V3 => [-pa.tz * Math.sign(d), 0, pa.tx * Math.sign(d)];
        faceQuad(stone, P3(pa, dA, ya + y0), P3(pb, dA, yb + y0), P3(pb, dA, yb + y1), P3(pa, dA, ya + y1), side(dA), ex);
        faceQuad(stone, P3(pa, dB, ya + y0), P3(pb, dB, yb + y0), P3(pb, dB, yb + y1), P3(pa, dB, ya + y1), side(dB), ex);
        faceQuad(stone, P3(pa, dA, ya + y1), P3(pb, dA, yb + y1), P3(pb, dB, yb + y1), P3(pa, dB, ya + y1), [0, 1, 0], ex);
        faceQuad(stone, P3(pa, dA, ya + y0), P3(pb, dA, yb + y0), P3(pb, dB, yb + y0), P3(pa, dB, ya + y0), [0, -1, 0], ex);
      };
      for (let i = 0; i < nP; i++) {
        const s0 = postS[i];
        const s1 = postS[i + 1];
        beam(s0, s1, baseW, 0, 0.14, CAP);
        if (spec.rail === 'post') {
          beam(s0 + 0.12, s1 - 0.12, 0.12, 0.86, 0.99, RAIL);
          beam(s0 + 0.12, s1 - 0.12, 0.1, 0.42, 0.53, RAIL);
        } else {
          beam(s0 + 0.13, s1 - 0.13, 0.14, 0.14, 0.7, RAIL);
          beam(s0 + 0.13, s1 - 0.13, 0.2, 0.7, 0.78, CAP);
        }
      }
      for (const s of postS) {
        const p = at(s);
        const y = deckY(s);
        const rot = Math.atan2(-p.tz, p.tx);
        const cx = p.x - p.tz * dC;
        const cz = p.z + p.tx * dC;
        if (spec.rail === 'post') {
          stone.box(cx, y + 0.14, cz, 0.24, 0.98, 0.24, rot, { color: RAIL });
          stone.prism(cx, y + 1.12, cz, 0.17, 0.02, y + 1.24, 4, rot + Math.PI / 4, { color: CAP }, false);
        } else {
          stone.box(cx, y + 0.14, cz, 0.26, 0.72, 0.26, rot, { color: RAIL });
          stone.box(cx, y + 0.86, cz, 0.32, 0.06, 0.32, rot, { color: CAP });
        }
      }
    }
    // 拱腹（券洞内壁）与拱脚
    {
      const N = 26;
      for (let i = 0; i < N; i++) {
        const t0 = (Math.PI * i) / N;
        const t1 = (Math.PI * (i + 1)) / N;
        const pa = at(sArch - Math.cos(t0) * r);
        const pb = at(sArch - Math.cos(t1) * r);
        const tm = (t0 + t1) / 2;
        const m = 0.9 + 0.2 * hash2(i, 53);
        faceQuad(
          stone,
          P3(pa, half, springY + Math.sin(t0) * r),
          P3(pb, half, springY + Math.sin(t1) * r),
          P3(pb, -half, springY + Math.sin(t1) * r),
          P3(pa, -half, springY + Math.sin(t0) * r),
          [pa.tx * Math.cos(tm), -Math.sin(tm), pa.tz * Math.cos(tm)],
          { color: [DARK[0] * m, DARK[1] * m, DARK[2] * m] as RGB3 },
        );
      }
      for (const sgn of [1, -1]) {
        const p = at(sArch + sgn * r);
        faceQuad(stone, P3(p, -half, found), P3(p, half, found), P3(p, half, springY), P3(p, -half, springY), [-p.tx * sgn, 0, -p.tz * sgn], { color: DARK });
      }
    }
    // 桥灯：仿古灯柱，夜间由点精灵发光
    for (let s = 14, k = 0; s < L - 10; s += 26, k++) {
      const sg = k % 2 ? -1 : 1;
      const p = at(s);
      const y = deckY(s);
      const x = p.x - p.tz * sg * (half - baseW / 2);
      const z = p.z + p.tx * sg * (half - baseW / 2);
      addLamp(x, y + 4.2, z, y + 0.1, (s * 0.37 + x * 0.011) % 1);
      stone.box(x, y + 4.2, z, 0.36, 0.5, 0.36, 0, { color: POLE });
      stone.prism(x, y + 4.7, z, 0.3, 0.03, y + 4.95, 4, Math.PI / 4, { color: POLE }, false);
    }
  };
  for (const b of data.bridges) {
    const spec = STONE_ARCH[b.name];
    if (!spec) continue;
    const a = b.pts[0];
    const hasRoad = data.roads.some((r) => r.bridge && r.cls === b.cls && Math.abs(r.pts[0] - a[0]) < 1.5 && Math.abs(r.pts[1] - a[1]) < 1.5);
    if (hasRoad) buildStoneArch(b, spec);
  }

  // 桥梁索引：按起点 4 m 网格 + 等级匹配对应的道路段
  const cell = new Map<string, Bridge[]>();
  const key = (x: number, z: number) => Math.floor(x / 4) + ',' + Math.floor(z / 4);
  for (const b of data.bridges) {
    const [x0, z0] = b.pts[0];
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const k = key(x0 + dx * 4, z0 + dz * 4);
        const list = cell.get(k);
        if (list) list.push(b);
        else cell.set(k, [b]);
      }
  }
  const used = new Set<Bridge>();
  const elevated: Road[] = [];

  const groundRoad = (r: Road) => {
    const maxStep = r.cls <= 3 ? 8 : r.cls <= 5 ? 12 : 16;
    const S = resample(r.pts, maxStep);
    if (S.length < 2) return;
    const half = widths[r.cls] / 2;
    const paving = r.cls === 6 || r.cls >= 7;
    const off = r.cls >= 7 ? 0.22 : 0.14;
    const ys: number[][] = [];
    for (const p of S) {
      const hC = hf.heightAt(p.x, p.z);
      const hL = hf.heightAt(p.x - p.tz * half, p.z + p.tx * half);
      const hR = hf.heightAt(p.x + p.tz * half, p.z - p.tx * half);
      if (r.cls <= 5) ys.push([hR + off, Math.max(hC, (hL + hR) / 2) + off, hL + off]);
      else {
        const y = Math.max(hC, hL, hR) + off;
        ys.push([y, y, y]);
      }
    }
    ribbon(ground, S, half, ys, r.cls, paving ? 1 : 0);
    if (r.cls >= 2 && r.cls <= 5) {
      let next = 17;
      let side = 1;
      for (const p of S) {
        if (p.s < next) continue;
        next = p.s + 34;
        const d = (half + 0.7) * side;
        side = -side;
        const x = p.x - p.tz * d;
        const z = p.z + p.tx * d;
        if (hf.inBasin(x, z) && hf.sdfAt(x, z) < 0.5) continue;
        const g = hf.heightAt(x, z);
        addLamp(x, g + 7.2, z, g - 0.3, (p.s * 0.37 + p.x * 0.011) % 1);
      }
    }
  };

  const buildBridge = (b: Bridge) => {
    const flat = new Float32Array(b.pts.length * 2);
    b.pts.forEach((p, i) => {
      flat[i * 2] = p[0];
      flat[i * 2 + 1] = p[1];
    });
    const arch = b.kind === 'arch';
    const S = resample(flat, arch ? 2.5 : 4);
    if (S.length < 2) return;
    const n = S.length;
    const L = S[n - 1].s;
    const hA = hf.heightAt(S[0].x, S[0].z);
    const hB = hf.heightAt(S[n - 1].x, S[n - 1].z);
    const a = clamp(L * 0.3, 2.5, 13);
    const rise = arch ? clamp(a * 2 * 0.2, 1.8, 5) : Math.min(0.6, L * 0.03);
    const midMin = wl + (arch ? 2.4 : 1.2);
    const humpHalf = Math.max(a * 1.7, L * 0.3);
    const deckY = (s: number) => {
      const t = clamp(s / L, 0, 1);
      const base = hA + (hB - hA) * t;
      const f = arch ? 1 - smoothstep(0, humpHalf, Math.abs(s - L / 2)) : 4 * t * (1 - t);
      return base + rise * f + Math.max(0, midMin - base) * Math.min(1, 1.6 * f);
    };
    const half = Math.max(b.width, arch ? 5 : 3.6) / 2;
    const ys = S.map((p) => deckY(p.s));
    ribbon(decks, S, half, ys, b.cls, 2);
    const yBase = wl - 0.9;
    const crown = deckY(L / 2) - 0.8;
    const bot = (s: number) => {
      if (!arch) return deckY(s) - 0.55;
      const d = Math.abs(s - L / 2) / a;
      return d < 1 ? yBase + (crown - yBase) * Math.sqrt(1 - d * d) : yBase - 0.7;
    };
    const ph = 0.95;
    const pt = 0.28;
    for (let i = 0; i < n - 1; i++) {
      const s0 = S[i].s;
      const s1 = S[i + 1].s;
      const b0 = bot(s0);
      const b1 = bot(s1);
      const y0 = ys[i];
      const y1 = ys[i + 1];
      const ex = { color: STONE };
      const exL = { color: STONE_LIGHT };
      strip(stone, S, i, half, b0, b1, half, y0 + ph, y1 + ph, 'out+', ex);
      strip(stone, S, i, -half, b0, b1, -half, y0 + ph, y1 + ph, 'out-', ex);
      strip(stone, S, i, half - pt, y0, y1, half - pt, y0 + ph, y1 + ph, 'out-', exL);
      strip(stone, S, i, -half + pt, y0, y1, -half + pt, y0 + ph, y1 + ph, 'out+', exL);
      strip(stone, S, i, half - pt, y0 + ph, y1 + ph, half, y0 + ph, y1 + ph, 'up', exL);
      strip(stone, S, i, -half + pt, y0 + ph, y1 + ph, -half, y0 + ph, y1 + ph, 'up', exL);
      if (arch) {
        const in0 = Math.abs(s0 - L / 2) < a;
        const in1 = Math.abs(s1 - L / 2) < a;
        if (in0 && in1) strip(stone, S, i, -half, b0, b1, half, b0, b1, 'down', ex);
      } else {
        strip(stone, S, i, -half, b0, b1, half, b0, b1, 'down', ex);
      }
    }
    if (arch) {
      // 望柱
      for (let s = 1; s < L; s += 3.2) {
        let i = 0;
        while (i < n - 2 && S[i + 1].s < s) i++;
        const p = S[i];
        const y = deckY(s);
        const rot = Math.atan2(-p.tz, p.tx);
        stone.box(p.x - p.tz * (half - 0.14), y + ph, p.z + p.tx * (half - 0.14), 0.3, 0.45, 0.3, rot, { color: STONE_LIGHT });
        stone.box(p.x + p.tz * (half - 0.14), y + ph, p.z - p.tx * (half - 0.14), 0.3, 0.45, 0.3, rot, { color: STONE_LIGHT });
      }
    } else if (L > 14) {
      for (const f of [1 / 3, 2 / 3]) {
        let i = 0;
        while (i < n - 2 && S[i + 1].s < L * f) i++;
        const p = S[i];
        const top = deckY(L * f) - 0.55;
        const g = Math.min(hf.heightAt(p.x, p.z), wl) - 1;
        if (top - g > 0.6) stone.box(p.x, g, p.z, 0.9, top - g, half * 1.7, Math.atan2(-p.tz, p.tx), { color: STONE });
      }
    }
  };

  for (const r of data.roads) {
    let matched: Bridge | null = null;
    if (r.bridge && r.pts.length >= 4) {
      const cands = cell.get(key(r.pts[0], r.pts[1]));
      if (cands)
        for (const b of cands) {
          if (used.has(b) || b.cls !== r.cls) continue;
          if (Math.abs(b.pts[0][0] - r.pts[0]) < 1.5 && Math.abs(b.pts[0][1] - r.pts[1]) < 1.5) {
            matched = b;
            break;
          }
        }
    }
    if (matched) {
      used.add(matched);
      if (matched.kind === 'elevated') elevated.push(r);
      else if (!STONE_ARCH[matched.name]) buildBridge(matched);
    } else {
      const t = trim.get(r);
      if (!t) groundRoad(r);
      else {
        let total = 0;
        for (let i = 2; i < r.pts.length; i += 2) total += Math.hypot(r.pts[i] - r.pts[i - 2], r.pts[i + 1] - r.pts[i - 1]);
        const pts = cutPts(r.pts, t[0], total - t[1]);
        if (pts.length >= 4) groundRoad({ ...r, pts });
      }
    }
  }

  // 高架：把首尾相接的段串成链，桥面在链两端 70 m 内由地面过渡到 +7 m
  {
    const m = elevated.length;
    const next = new Array<number>(m).fill(-1);
    const prev = new Array<number>(m).fill(-1);
    for (let i = 0; i < m; i++) {
      const a = elevated[i].pts;
      const ax = a[a.length - 2];
      const az = a[a.length - 1];
      let best = -1;
      let bd = 2.5;
      for (let j = 0; j < m; j++) {
        if (j === i) continue;
        const d = Math.hypot(elevated[j].pts[0] - ax, elevated[j].pts[1] - az);
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
      if (best >= 0 && prev[best] < 0) {
        next[i] = best;
        prev[best] = i;
      }
    }
    const done = new Array<boolean>(m).fill(false);
    const chains: number[][] = [];
    for (let i = 0; i < m; i++) if (prev[i] < 0 && !done[i]) {
      const c: number[] = [];
      for (let k = i; k >= 0 && !done[k]; k = next[k]) {
        done[k] = true;
        c.push(k);
      }
      chains.push(c);
    }
    for (let i = 0; i < m; i++) if (!done[i]) {
      done[i] = true;
      chains.push([i]);
    }
    for (const c of chains) {
      const S: Sample[] = [];
      for (const k of c) {
        const part = resample(elevated[k].pts, 8, S.length ? S[S.length - 1].s : 0);
        if (S.length && part.length) part.shift();
        for (const p of part) S.push(p);
      }
      if (S.length < 2) continue;
      const n = S.length;
      const L = S[n - 1].s;
      const gs = S.map((p) => hf.heightAt(p.x, p.z));
      const raw = S.map((p, i) => {
        const off = 7 * smoothstep(0, 70, Math.min(p.s, L - p.s));
        let y = gs[i] + off + 0.15;
        const w = waterAt(p.x, p.z);
        if (w > -1e8) y = Math.max(y, w + 13);
        return y;
      });
      const ys = raw.map((_, i) => {
        let sum = 0;
        let cnt = 0;
        for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++) {
          sum += raw[j];
          cnt++;
        }
        return Math.max(sum / cnt, gs[i] + 0.15);
      });
      const cls = elevated[c[0]].cls;
      const half = widths[cls] / 2 + 0.5;
      ribbon(decks, S, half, ys, cls, 3);
      for (let i = 0; i < n - 1; i++) {
        const y0 = ys[i];
        const y1 = ys[i + 1];
        const ex = { color: CONCRETE };
        strip(stone, S, i, half, y0 - 1, y1 - 1, half, y0 + 0.9, y1 + 0.9, 'out+', ex);
        strip(stone, S, i, -half, y0 - 1, y1 - 1, -half, y0 + 0.9, y1 + 0.9, 'out-', ex);
        strip(stone, S, i, half - 0.4, y0, y1, half - 0.4, y0 + 0.9, y1 + 0.9, 'out-', ex);
        strip(stone, S, i, -half + 0.4, y0, y1, -half + 0.4, y0 + 0.9, y1 + 0.9, 'out+', ex);
        strip(stone, S, i, half - 0.4, y0 + 0.9, y1 + 0.9, half, y0 + 0.9, y1 + 0.9, 'up', ex);
        strip(stone, S, i, -half + 0.4, y0 + 0.9, y1 + 0.9, -half, y0 + 0.9, y1 + 0.9, 'up', ex);
        strip(stone, S, i, -half, y0 - 1, y1 - 1, half, y0 - 1, y1 - 1, 'down', ex);
      }
      let nextPier = 15;
      let nextLamp = 20;
      for (let i = 0; i < n; i++) {
        const p = S[i];
        elevPts.push(p.x, p.z);
        if (p.s >= nextPier && ys[i] - gs[i] > 3.2) {
          nextPier = p.s + 30;
          const g = Math.min(gs[i], waterAt(p.x, p.z) > -1e8 ? waterAt(p.x, p.z) - 2 : gs[i]) - 1;
          const top = ys[i] - 1;
          if (top - g > 0.5) stone.box(p.x, g, p.z, 1.8, top - g, Math.min(half * 1.4, 9), Math.atan2(-p.tz, p.tx), { color: CONCRETE });
        }
        if (p.s >= nextLamp && ys[i] - gs[i] > 3) {
          nextLamp = p.s + 42;
          addLamp(p.x, ys[i] + 8.2, p.z, ys[i], (p.s * 0.29 + p.x * 0.013) % 1);
        }
      }
    }
  }

  const roadMat = createRoadMaterial();
  if (ground.vertexCount) {
    const mesh = new THREE.Mesh(ground.build(), roadMat);
    mesh.name = 'roads-ground';
    mesh.receiveShadow = true;
    mesh.layers.set(LAYER_NO_REFLECT);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  if (decks.vertexCount) {
    const mesh = new THREE.Mesh(decks.build(), roadMat);
    mesh.name = 'roads-decks';
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  if (stone.vertexCount) {
    const mesh = new THREE.Mesh(stone.build(), createLitMaterial({ key: 'road-stone', roughness: 0.88, noise: 0.35, snow: 1, wet: 0.8 }));
    mesh.name = 'roads-stone';
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }

  let lamps: THREE.Points | null = null;
  const lampUniforms = { uNight: U.uNight, uTime: U.uTime, uPx: { value: 800 }, uFogD: { value: 0.0001 } };
  if (lampPos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lampPos, 3));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(lampSeed, 1));
    g.computeBoundingSphere();
    lamps = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: lampUniforms, vertexShader: LAMP_VERT, fragmentShader: LAMP_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    lamps.name = 'street-lamps';
    lamps.frustumCulled = false;
    group.add(lamps);
  }

  return {
    group,
    elevatedPts: new Float32Array(elevPts),
    update(fogDensity: number, bufferHeight: number, fovDeg: number) {
      lampUniforms.uFogD.value = fogDensity;
      lampUniforms.uPx.value = bufferHeight / (2 * Math.tan((fovDeg * Math.PI) / 360));
      if (lamps) lamps.visible = U.uNight.value > 0.02;
    },
  };
}
