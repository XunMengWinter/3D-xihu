import * as THREE from 'three';
import { LAYER_NO_REFLECT } from '../config';
import type { Building, WorldData } from '../data/loader';
import type { HeightField } from './heightfield';
import { U } from './uniforms';
import { inject, GLSL_NOISE } from './materials';
import { Geo } from './geo';
import type { Extras, V3 } from './geo';

const TILE = 500;

function upQuad(g: Geo, p0: V3, p1: V3, p2: V3, p3: V3, ex?: Extras): void {
  const ny = (p1[2] - p0[2]) * (p3[0] - p0[0]) - (p1[0] - p0[0]) * (p3[2] - p0[2]);
  if (ny >= 0) g.quadFlat(p0, p1, p2, p3, ex);
  else g.quadFlat(p0, p3, p2, p1, ex);
}

function facingTri(g: Geo, p0: V3, p1: V3, p2: V3, dir: V3, ex?: Extras): void {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0];
  const vy = p2[1] - p0[1];
  const vz = p2[2] - p0[2];
  const d = (uy * vz - uz * vy) * dir[0] + (uz * vx - ux * vz) * dir[1] + (ux * vy - uy * vx) * dir[2];
  if (d >= 0) g.triFlat(p0, p1, p2, ex);
  else g.triFlat(p0, p2, p1, ex);
}

const FRAG_PARS = /* glsl */ `
uniform float uSnow;
uniform float uWet;
uniform float uNight;
varying vec4 vBld;
varying float vKind;
${GLSL_NOISE}
`;

const FRAG_MAIN = /* glsl */ `
{
  float u = vBld.x;
  float v = vBld.y;
  float style = vBld.z;
  float seed = vBld.w;
  float dist = length(cameraPosition - vWPos);
  float lod = smoothstep(250.0, 800.0, dist);
  vec3 wn = normalize(vWNormal);
  vec3 col;
  float rough = 0.86;
  vec3 emis = vec3(0.0);
  if (vKind < 0.5) {
    if (style < 0.5) col = mix(vec3(0.56, 0.55, 0.53), vec3(0.7, 0.67, 0.62), seed);
    else if (style < 1.5) col = vec3(0.84, 0.83, 0.8);
    else if (style < 2.5) col = mix(vec3(0.62, 0.56, 0.49), vec3(0.74, 0.71, 0.67), seed);
    else col = mix(vec3(0.26, 0.33, 0.4), vec3(0.38, 0.4, 0.42), seed);
    float floorH = 3.3;
    float bayW = style > 2.5 ? 1.7 : 3.1;
    vec2 cell = vec2(u / bayW, v / floorH);
    vec2 id = floor(cell);
    vec2 f = fract(cell);
    float h1 = hash12(id + seed * 97.0);
    if (style > 2.5) {
      vec2 gq = abs(f - 0.5);
      float mull = smoothstep(0.42, 0.47, max(gq.x, gq.y)) * (1.0 - lod * 0.6);
      col = mix(col * (0.7 + 0.6 * h1), vec3(0.16, 0.17, 0.18), mull);
      rough = mix(0.14, 0.55, mull);
      float lit = step(0.5, hash12(id * 1.7 + seed * 31.0));
      emis = mix(vec3(1.0, 0.86, 0.62), vec3(0.78, 0.88, 1.0), step(0.75, hash12(id + 3.3))) * lit * (1.0 - mull);
      emis = mix(emis, vec3(1.0, 0.86, 0.62) * 0.2, lod);
    } else if (style < 1.5) {
      vec2 gq = abs(f - vec2(0.5, 0.56));
      float win = step(gq.x, 0.13) * step(gq.y, 0.19) * step(0.55, h1) * step(1.2, v);
      col = mix(col, vec3(0.15, 0.13, 0.11), win);
      emis = vec3(1.0, 0.74, 0.42) * win * step(0.6, hash12(id * 2.3 + seed * 11.0)) * 0.7;
      emis = mix(emis, vec3(1.0, 0.74, 0.42) * 0.03, lod);
    } else {
      vec2 gq = abs(f - vec2(0.5, 0.55));
      float win = step(gq.x, 0.29) * step(gq.y, 0.26) * step(0.8, v) * (1.0 - lod * 0.5);
      col = mix(col, vec3(0.12, 0.15, 0.18), win);
      rough = mix(rough, 0.22, win);
      float lit = step(0.52, hash12(id * 1.3 + seed * 53.0));
      emis = mix(vec3(1.0, 0.82, 0.55), vec3(0.8, 0.9, 1.0), step(0.82, hash12(id + 9.1))) * win * lit;
      emis = mix(emis, vec3(1.0, 0.82, 0.55) * 0.13, lod);
    }
    col *= mix(0.78, 1.0, smoothstep(0.0, 1.5, v));
    col *= 1.0 - uWet * 0.1;
  } else if (vKind < 1.5) {
    col = vec3(0.19, 0.2, 0.21) * (0.8 + 0.4 * vnoise(vWPos.xz * 1.6));
    col = mix(col, vec3(0.86, 0.89, 0.93), uSnow * smoothstep(0.15, 0.65, wn.y));
  } else {
    col = vec3(0.38, 0.38, 0.39) * (0.85 + 0.3 * vnoise(vWPos.xz * 0.7));
    col = mix(col, vec3(0.86, 0.89, 0.93), uSnow * 0.9);
  }
  diffuseColor.rgb = col;
  roughnessFactor = mix(rough, 0.3, uWet * 0.5);
  totalEmissiveRadiance += emis * uNight * 1.1;
}
`;

function createBuildingMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0 });
  inject(
    m,
    {
      uniforms: { uSnow: U.uSnow, uWet: U.uWet, uNight: U.uNight },
      vertexPars: 'attribute vec4 aBld;\nattribute float aKind;\nvarying vec4 vBld;\nvarying float vKind;',
      vertexMain: 'vBld = aBld;\nvKind = aKind;',
      fragmentPars: FRAG_PARS,
      fragmentRoughness: FRAG_MAIN,
    },
    'building',
  );
  return m;
}

interface Obb {
  cx: number;
  cz: number;
  ax: number;
  az: number;
  la: number;
  lb: number;
  area: number;
}

function minAreaObb(pts: Float32Array): Obb | null {
  const n = pts.length / 2;
  let best: Obb | null = null;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let ax = pts[j * 2] - pts[i * 2];
    let az = pts[j * 2 + 1] - pts[i * 2 + 1];
    const l = Math.hypot(ax, az);
    if (l < 0.05) continue;
    ax /= l;
    az /= l;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const u = pts[k * 2] * ax + pts[k * 2 + 1] * az;
      const v = -pts[k * 2] * az + pts[k * 2 + 1] * ax;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const cu = (u0 + u1) / 2;
      const cv = (v0 + v1) / 2;
      best = { cx: cu * ax - cv * az, cz: cu * az + cv * ax, ax, az, la: (u1 - u0) / 2, lb: (v1 - v0) / 2, area };
    }
  }
  return best;
}

export interface BuildingSystem {
  group: THREE.Group;
  count: number;
}

/**
 * 建筑体块：白墙黛瓦坡屋顶（景区）/ 现代立面窗格 / 玻璃幕墙，夜间窗灯。
 * skip：已被历史建筑系统接管的轮廓（见 heritage/index.ts），不再重复渲染。
 */
export function createBuildings(data: WorldData, hf: HeightField, elevatedPts: Float32Array, skip?: Set<Building>): BuildingSystem {
  const group = new THREE.Group();
  group.name = 'buildings';
  const material = createBuildingMaterial();
  const tiles = new Map<number, Geo>();

  // 高架避让：12 m 网格
  const avoid = new Map<string, number[]>();
  for (let i = 0; i < elevatedPts.length; i += 2) {
    const k = Math.floor(elevatedPts[i] / 12) + ',' + Math.floor(elevatedPts[i + 1] / 12);
    const list = avoid.get(k);
    if (list) list.push(elevatedPts[i], elevatedPts[i + 1]);
    else avoid.set(k, [elevatedPts[i], elevatedPts[i + 1]]);
  }
  const nearElevated = (x: number, z: number, r: number): boolean => {
    const ci = Math.floor(x / 12);
    const cj = Math.floor(z / 12);
    const reach = 12 + r;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) {
        const list = avoid.get(ci + di + ',' + (cj + dj));
        if (!list) continue;
        for (let k = 0; k < list.length; k += 2) if (Math.hypot(list[k] - x, list[k + 1] - z) < reach) return true;
      }
    return false;
  };

  let count = 0;
  for (const b of data.buildings) {
    if (skip && skip.has(b)) continue;
    const pts = b.pts;
    let n = pts.length / 2;
    if (n >= 2 && Math.hypot(pts[0] - pts[(n - 1) * 2], pts[1] - pts[(n - 1) * 2 + 1]) < 0.2) n--;
    if (n < 3) continue;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < n; i++) {
      cx += pts[i * 2];
      cz += pts[i * 2 + 1];
    }
    cx /= n;
    cz /= n;
    if (hf.inBasin(cx, cz) && hf.sdfAt(cx, cz) < -2) continue;
    let radius = 0;
    for (let i = 0; i < n; i++) radius = Math.max(radius, Math.hypot(pts[i * 2] - cx, pts[i * 2 + 1] - cz));
    if (avoid.size && nearElevated(cx, cz, radius)) continue;

    const gy = hf.heightAt(cx, cz);
    let gmin = gy;
    for (let i = 0; i < n; i++) gmin = Math.min(gmin, hf.heightAt(pts[i * 2], pts[i * 2 + 1]));
    const base = gmin - 1.5;
    const top = gy + b.h;
    const seed = ((Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453) % 1 + 1) % 1;
    const style = b.style;

    const ti = Math.floor((cx + 5250) / TILE);
    const tj = Math.floor((cz + 5250) / TILE);
    const tk = ti * 100 + tj;
    let g = tiles.get(tk);
    if (!g) {
      g = new Geo({ aBld: 4, aKind: 1 });
      tiles.set(tk, g);
    }

    // 墙体
    let area2 = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area2 += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
    }
    const ccw = area2 < 0;
    let per = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = pts[i * 2];
      const z0 = pts[i * 2 + 1];
      const x1 = pts[j * 2];
      const z1 = pts[j * 2 + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      const u0 = per;
      const u1 = per + len;
      per = u1;
      const v0 = base - gy;
      const v1 = top - gy;
      // 顶点顺序决定朝向：area2<0 时 (p0,p1) 顺序的外法线为 (-dz,0,dx)
      const s = ccw ? 1 : -1;
      const nx = (-(z1 - z0) / len) * s;
      const nz = ((x1 - x0) / len) * s;
      const ia = g.v(x0, base, z0, nx, 0, nz, { aBld: [ccw ? u0 : u1, v0, style, seed], aKind: 0 });
      const ib = g.v(x1, base, z1, nx, 0, nz, { aBld: [ccw ? u1 : u0, v0, style, seed], aKind: 0 });
      const ic = g.v(x1, top, z1, nx, 0, nz, { aBld: [ccw ? u1 : u0, v1, style, seed], aKind: 0 });
      const id = g.v(x0, top, z0, nx, 0, nz, { aBld: [ccw ? u0 : u1, v1, style, seed], aKind: 0 });
      if (ccw) g.quad(ia, ib, ic, id);
      else g.quad(ib, ia, id, ic);
    }

    // 屋顶
    const obb = minAreaObb(pts);
    const foot = Math.abs(area2) / 2;
    if (b.roof === 1 && obb && foot / obb.area > 0.72 && obb.lb < 22) {
      const o = style === 1 ? 0.7 : 0.45;
      const rh = Math.min(style === 1 ? 4.2 : 3.2, Math.max(1.0, obb.lb * (style === 1 ? 0.62 : 0.5)));
      const bx = -obb.az;
      const bz = obb.ax;
      const Q = (u: number, v: number, y: number): V3 => [obb.cx + obb.ax * u + bx * v, y, obb.cz + obb.az * u + bz * v];
      const eaveY = top - 0.12;
      const midY = top + rh * 0.36;
      const ridgeY = top + rh;
      const ex = { aBld: [0, 0, style, seed], aKind: 1 };
      for (const sgn of [1, -1]) {
        const e0 = Q(-(obb.la + o), sgn * (obb.lb + o), eaveY);
        const e1 = Q(obb.la + o, sgn * (obb.lb + o), eaveY);
        const m0 = Q(-(obb.la + o * 0.6), sgn * (obb.lb + o) * 0.52, midY);
        const m1 = Q(obb.la + o * 0.6, sgn * (obb.lb + o) * 0.52, midY);
        const r0 = Q(-(obb.la + o * 0.3), 0, ridgeY);
        const r1 = Q(obb.la + o * 0.3, 0, ridgeY);
        upQuad(g, e0, e1, m1, m0, ex);
        upQuad(g, m0, m1, r1, r0, ex);
      }
      const wall = { aBld: [0, b.h, style, seed], aKind: 0 };
      for (const sgn of [1, -1]) {
        const p0 = Q(sgn * obb.la, -obb.lb, top);
        const p1 = Q(sgn * obb.la, obb.lb, top);
        const p2 = Q(sgn * obb.la, 0, top + rh);
        facingTri(g, p0, p1, p2, [sgn * obb.ax, 0, sgn * obb.az], wall);
      }
    } else {
      const contour: THREE.Vector2[] = [];
      for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(pts[i * 2], pts[i * 2 + 1]));
      let faces: number[][];
      try {
        faces = THREE.ShapeUtils.triangulateShape(contour, []);
      } catch {
        continue;
      }
      const ex = { aBld: [0, b.h, style, seed], aKind: 2 };
      for (const f of faces) {
        const p0: V3 = [pts[f[0] * 2], top, pts[f[0] * 2 + 1]];
        const p1: V3 = [pts[f[1] * 2], top, pts[f[1] * 2 + 1]];
        const p2: V3 = [pts[f[2] * 2], top, pts[f[2] * 2 + 1]];
        facingTri(g, p0, p1, p2, [0, 1, 0], ex);
      }
    }
    count++;
  }

  for (const g of tiles.values()) {
    if (!g.vertexCount) continue;
    const mesh = new THREE.Mesh(g.build(), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  void LAYER_NO_REFLECT;
  return { group, count };
}
