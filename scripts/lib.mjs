// 构建期纯函数库：几何、拼接、距离变换、高度函数、分类启发式。供 bake.mjs 与单元测试共用。

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const lerp = (a, b, t) => a + (b - a) * t;

/** 有符号面积（世界坐标 x,z）。 */
export function ringArea(r) {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const [x1, z1] = r[i];
    const [x2, z2] = r[(i + 1) % n];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

export function pointInRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0];
    const zi = r[i][1];
    const xj = r[j][0];
    const zj = r[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** 点到闭合环边界的最近距离（米）。 */
export function distToRing(x, z, r) {
  let best = Infinity;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const ax = r[j][0];
    const az = r[j][1];
    const bx = r[i][0] - ax;
    const bz = r[i][1] - az;
    const l2 = bx * bx + bz * bz;
    const t = l2 > 0 ? clamp(((x - ax) * bx + (z - az) * bz) / l2, 0, 1) : 0;
    const dx = x - (ax + bx * t);
    const dz = z - (az + bz * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/**
 * 把一组 way（节点 id 序列）首尾相连拼接成闭合环。
 * 返回 [{ nd: [...], closed }]。无法闭合的片段也会返回（closed=false）供调用方报告。
 */
export function stitchRings(segments) {
  const segs = segments.filter((s) => s && s.length >= 2).map((nd) => ({ nd: nd.slice(), used: false }));
  const byNode = new Map();
  segs.forEach((s, i) => {
    for (const k of [0, s.nd.length - 1]) {
      const key = s.nd[k];
      if (!byNode.has(key)) byNode.set(key, []);
      byNode.get(key).push(i);
    }
  });
  const rings = [];
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].used) continue;
    segs[i].used = true;
    const ring = segs[i].nd.slice();
    let guard = 0;
    while (ring[0] !== ring[ring.length - 1] && guard++ < 20000) {
      const tail = ring[ring.length - 1];
      let next = null;
      let rev = false;
      for (const ci of byNode.get(tail) || []) {
        if (segs[ci].used) continue;
        next = segs[ci];
        rev = next.nd[0] !== tail;
        break;
      }
      if (!next) break;
      next.used = true;
      const add = rev ? next.nd.slice().reverse() : next.nd;
      for (let k = 1; k < add.length; k++) ring.push(add[k]);
    }
    rings.push({ nd: ring, closed: ring[0] === ring[ring.length - 1] });
  }
  return rings;
}

/** Felzenszwalb & Huttenlocher 欧氏距离变换（像素单位）。feature[i]=1 表示特征像素。 */
function dt1d(f, n, d, v, z) {
  const INF = 1e20;
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s;
    for (;;) {
      const p = v[k];
      s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
      if (s <= z[k] && k > 0) k--;
      else break;
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

export function edt(feature, w, h) {
  const INF = 1e20;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const z = new Float64Array(n + 1);
  const v = new Int32Array(n);
  const out = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = feature[y * w + x] ? 0 : INF;
    dt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) out[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) f[x] = out[row + x];
    dt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) out[row + x] = Math.sqrt(d[x]);
  }
  return out;
}

/** 西湖盆地细网格高度函数。d=到水体的带符号距离（陆地>0，米），bare=裸地高程，wl=水位。 */
export function fineHeight(d, bare, wl) {
  if (d >= 0) {
    const bank = wl + 0.35 + 0.9 * smoothstep(0, 12, d);
    return Math.max(wl + 0.35, lerp(bank, bare, smoothstep(8, 45, d)));
  }
  return wl - 0.35 - 2.6 * smoothstep(0, 14, -d);
}

export function bilinear(arr, n, fx, fz) {
  const x = clamp(fx, 0, n - 1);
  const z = clamp(fz, 0, n - 1);
  const i = Math.min(n - 2, Math.floor(x));
  const j = Math.min(n - 2, Math.floor(z));
  const tx = x - i;
  const tz = z - j;
  const a = arr[j * n + i];
  const b = arr[j * n + i + 1];
  const c = arr[(j + 1) * n + i];
  const e = arr[(j + 1) * n + i + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + e) * tx * tz;
}

/** 道路等级表：[名称, 宽度(米)] */
export const ROAD_CLASSES = [
  ['motorway', 16],
  ['trunk', 14],
  ['primary', 12],
  ['secondary', 9],
  ['tertiary', 7],
  ['residential', 5],
  ['pedestrian', 5],
  ['footway', 2.2],
  ['steps', 1.6],
  ['track', 3],
];
const ROAD_ALIAS = {
  motorway_link: 'motorway',
  trunk_link: 'trunk',
  primary_link: 'primary',
  secondary_link: 'secondary',
  tertiary_link: 'tertiary',
  unclassified: 'residential',
  living_street: 'residential',
  service: 'residential',
  road: 'residential',
  path: 'footway',
  cycleway: 'footway',
  bridleway: 'footway',
};
const ROAD_SKIP = new Set(['proposed', 'construction', 'abandoned', 'disused', 'platform', 'corridor', 'raceway', 'elevator', 'bus_guideway']);

/** 返回道路等级索引；不渲染的道路返回 -1。 */
export function roadClass(hw) {
  if (!hw || ROAD_SKIP.has(hw)) return -1;
  const key = ROAD_ALIAS[hw] || hw;
  return ROAD_CLASSES.findIndex((c) => c[0] === key);
}

/**
 * 建筑高度/风格启发式（OSM 无高度数据）。
 * area 平方米；r1,r2 ∈ [0,1) 伪随机；scenic 位于风景名胜区内；cbd ∈ [0,1] 城市核心区权重。
 */
export function buildingSpec(area, r1, r2, { scenic = false, cbd = 0 } = {}) {
  let h;
  let style;
  let roof;
  if (area < 80) {
    h = 3 + r1 * 6;
    style = 2;
    roof = 1;
  } else if (area < 400) {
    h = 9 + r1 * 15;
    style = r2 < 0.5 ? 2 : 0;
    roof = r2 < 0.35 ? 1 : 0;
  } else {
    h = 18 + r1 * 27;
    style = r2 < 0.4 ? 0 : 3;
    roof = 0;
  }
  if (cbd > 0.05 && area >= 80) {
    h *= 1 + 1.3 * cbd;
    if (cbd > 0.5 && area > 300) {
      h = 45 + r1 * 55 * cbd;
      style = 3;
      roof = 0;
    }
  }
  if (scenic) {
    h = Math.min(h, 4 + r1 * 8);
    style = 1;
    roof = 1;
  }
  return { h: clamp(h, 3, 110), style, roof };
}

/** 确定性哈希 → [0,1) */
export function hash01(a, b) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash01(ix, iz);
  const b = hash01(ix + 1, iz);
  const c = hash01(ix, iz + 1);
  const d = hash01(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

export function fbm(x, z) {
  return 0.5 * valueNoise(x, z) + 0.25 * valueNoise(x * 2.1 + 7, z * 2.1 + 3) + 0.125 * valueNoise(x * 4.3 + 11, z * 4.3 + 5) + 0.0625 * valueNoise(x * 8.7 + 2, z * 8.7 + 9);
}

/** 拱桥矢高（米）。 */
export function bridgeRise(span, kind) {
  if (kind === 'arch') return clamp(span * 0.18, 1.5, 4.5);
  return 0;
}
