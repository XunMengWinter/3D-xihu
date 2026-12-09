import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HALF, W, LAYER_NO_REFLECT, clamp } from '../config';
import type { QualitySettings } from '../config';
import type { WorldData } from '../data/loader';
import type { HeightField } from './heightfield';
import { U } from './uniforms';
import { inject, GLSL_NOISE } from './materials';

const TILE = 250;
const NT = Math.ceil(W.size / TILE);

interface Species {
  name: string;
  c0: [number, number, number];
  c1: [number, number, number];
  /** 远景低模：水平半径、垂直半高、中心高度 */
  far: [number, number, number];
}

const SPECIES: Species[] = [
  { name: 'willow', c0: [0.3, 0.42, 0.14], c1: [0.39, 0.5, 0.18], far: [4.2, 3.75, 6.35] },
  { name: 'peach', c0: [0.88, 0.5, 0.6], c1: [0.97, 0.72, 0.78], far: [2.0, 1.6, 2.9] },
  { name: 'broadleaf', c0: [0.14, 0.29, 0.09], c1: [0.24, 0.4, 0.12], far: [4.2, 3.6, 7.2] },
  { name: 'hill', c0: [0.1, 0.22, 0.08], c1: [0.2, 0.33, 0.1], far: [3.8, 3.4, 4.6] },
  { name: 'conifer', c0: [0.06, 0.15, 0.08], c1: [0.1, 0.21, 0.1], far: [2.6, 5.25, 6.75] },
];

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 统一成非索引几何并附加 aPart（0 树干 / 1 树冠）与 aShade（树冠自下而上的明暗）。 */
function withAttrs(src: THREE.BufferGeometry, part: number, y0: number, y1: number): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src;
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const n = pos.count;
  const aPart = new Float32Array(n).fill(part);
  const aShade = new Float32Array(n);
  for (let i = 0; i < n; i++) aShade[i] = part === 0 ? 1 : 0.5 + 0.5 * clamp((pos.getY(i) - y0) / Math.max(0.01, y1 - y0), 0, 1);
  g.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
  g.setAttribute('aShade', new THREE.BufferAttribute(aShade, 1));
  return g;
}

function jitter(g: THREE.BufferGeometry, amt: number): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 1 + (hash3(Math.round(x * 8), Math.round(y * 8), Math.round(z * 8)) - 0.5) * amt;
    pos.setXYZ(i, x * k, y, z * k);
  }
  return g;
}

function trunk(r: number, h: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r * 0.65, r, h, 5, 1, true);
  g.translate(0, h / 2, 0);
  return withAttrs(g, 0, 0, h);
}

function roundBlob(rx: number, ry: number, cy: number, detail: number, ox = 0, oz = 0): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.scale(rx, ry, rx);
  g.translate(ox, cy, oz);
  return withAttrs(jitter(g, 0.3), 1, cy - ry, cy + ry);
}

/** 阔叶树冠：主冠 + 两个偏置小冠（高画质），打破球形轮廓。 */
function roundCanopy(rx: number, ry: number, cy: number, detail: number, multi: boolean): THREE.BufferGeometry {
  const parts = [roundBlob(rx, ry, cy, detail)];
  if (multi) {
    parts.push(roundBlob(rx * 0.66, ry * 0.62, cy + ry * 0.32, 0, rx * 0.5, rx * 0.22));
    parts.push(roundBlob(rx * 0.6, ry * 0.56, cy - ry * 0.12, 0, -rx * 0.46, -rx * 0.34));
  }
  return parts.length > 1 ? mergeGeometries(parts, false)! : parts[0];
}

function nearGeometry(sp: number, multi: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  if (sp === 0) {
    parts.push(trunk(0.24, 3.4));
    const R = 4.2;
    const H = 7.6;
    const y0 = 2.6;
    const prof = [
      [0.72 * R, y0],
      [0.96 * R, y0 + 0.22 * H],
      [R, y0 + 0.5 * H],
      [0.84 * R, y0 + 0.8 * H],
      [0.45 * R, y0 + 0.95 * H],
      [0.01, y0 + H],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const lathe = new THREE.LatheGeometry(prof, 9);
    parts.push(withAttrs(jitter(lathe, 0.16), 1, y0, y0 + H));
  } else if (sp === 1) {
    parts.push(trunk(0.13, 1.8));
    parts.push(roundCanopy(2.0, 1.6, 2.9, 1, multi));
  } else if (sp === 2) {
    parts.push(trunk(0.32, 4.4));
    parts.push(roundCanopy(4.2, 3.6, 7.2, 1, multi));
  } else if (sp === 3) {
    parts.push(roundCanopy(3.8, 3.4, 4.6, 1, multi));
  } else {
    const c1 = new THREE.ConeGeometry(2.6, 6.5, 7, 1, true);
    c1.translate(0, 1.5 + 3.25, 0);
    const c2 = new THREE.ConeGeometry(1.9, 6.0, 7, 1, true);
    c2.translate(0, 6.0 + 3.0, 0);
    parts.push(withAttrs(c1, 1, 1.5, 12));
    parts.push(withAttrs(c2, 1, 1.5, 12));
  }
  return mergeGeometries(parts, false)!;
}

function farGeometry(sp: number): THREE.BufferGeometry {
  if (sp === 4) {
    const g = new THREE.ConeGeometry(1, 2, 6, 1, true);
    return withAttrs(g, 1, -1, 1);
  }
  const g = new THREE.IcosahedronGeometry(1, 0);
  // 球面法线：低模也呈圆润的明暗
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    nor.setXYZ(i, v.x, v.y, v.z);
  }
  return withAttrs(g, 1, -1, 1);
}

const VERT_PARS = /* glsl */ `
attribute float aPart;
attribute float aShade;
varying float vPart;
varying float vShade;
uniform float uTime;
uniform float uWind;
`;
const VERT_SWAY = /* glsl */ `
#ifdef USE_INSTANCING
  float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.17;
  float sw = aPart * uWind * 0.012 * transformed.y;
  transformed.x += sin(uTime * 1.3 + ph + transformed.y * 0.35) * sw;
  transformed.z += cos(uTime * 1.05 + ph * 1.3 + transformed.y * 0.3) * sw;
#endif
`;
const FRAG_PARS = /* glsl */ `
varying float vPart;
varying float vShade;
uniform float uSnow;
uniform float uWet;
${GLSL_NOISE}
`;
const FRAG_COLOR = /* glsl */ `
{
  vec3 wn = normalize(vWNormal);
  vec3 base = diffuseColor.rgb;
  if (vPart < 0.5) base = vec3(0.17, 0.13, 0.1);
  base *= mix(0.5, 1.0, vShade);
  base *= 0.8 + 0.4 * vnoise(vWPos.xz * 1.7 + vWPos.y * 1.3);
  float sn = uSnow * step(0.5, vPart) * smoothstep(0.05, 0.65, wn.y) * 0.6;
  base = mix(base, vec3(0.85, 0.88, 0.92), sn);
  diffuseColor.rgb = base;
}
`;

function createTreeMaterial(near: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
  inject(
    m,
    {
      uniforms: { uTime: U.uTime, uWind: U.uWind, uSnow: U.uSnow, uWet: U.uWet },
      vertexPars: VERT_PARS,
      vertexTransform: near ? VERT_SWAY : '',
      vertexMain: 'vPart = aPart;\nvShade = aShade;',
      fragmentPars: FRAG_PARS,
      fragmentColor: FRAG_COLOR,
    },
    near ? 'tree-near' : 'tree-far',
  );
  return m;
}

interface Entry {
  lod: 0 | 1;
  meshes: THREE.InstancedMesh[];
  instances: number;
  used: number;
}

export interface Vegetation {
  group: THREE.Group;
  update(focus: THREE.Vector3, quality: QualitySettings, viewDist?: number): void;
  stats(): { near: number; far: number; instances: number };
}

export function createVegetation(data: WorldData, hf: HeightField, multi = false): Vegetation {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const tree = data.trees;
  const deq = (v: number) => (v / 65535) * W.size - HALF;

  // 按 250 m 瓦片建立树木索引
  const counts = new Int32Array(NT * NT + 1);
  const tileOf = (t: number) => {
    const i = clamp(Math.floor((deq(tree.x[t]) + HALF) / TILE), 0, NT - 1);
    const j = clamp(Math.floor((deq(tree.z[t]) + HALF) / TILE), 0, NT - 1);
    return j * NT + i;
  };
  for (let t = 0; t < tree.count; t++) counts[tileOf(t) + 1]++;
  for (let i = 0; i < NT * NT; i++) counts[i + 1] += counts[i];
  const tileIndex: Int32Array[] = [];
  {
    const fill = new Int32Array(NT * NT);
    const all = new Int32Array(tree.count);
    for (let t = 0; t < tree.count; t++) {
      const f = tileOf(t);
      all[counts[f] + fill[f]++] = t;
    }
    for (let i = 0; i < NT * NT; i++) tileIndex.push(all.subarray(counts[i], counts[i + 1]));
  }

  const geoNear = SPECIES.map((_, sp) => nearGeometry(sp, multi));
  const geoFar = [farGeometry(0), farGeometry(4)];
  const matNear = createTreeMaterial(true);
  const matFar = createTreeMaterial(false);

  const makeInstanced = (geo: THREE.BufferGeometry, mat: THREE.Material, list: number[], sp: number, lod: 0 | 1): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    const m = mesh.instanceMatrix.array as Float32Array;
    const col = new Float32Array(list.length * 3);
    const S = SPECIES[sp];
    for (let k = 0; k < list.length; k++) {
      const t = list[k];
      const x = deq(tree.x[t]);
      const z = deq(tree.z[t]);
      const y = hf.heightAt(x, z);
      const s = 0.75 + (tree.size[t] / 255) * 0.6;
      const rot = (tree.rot[t] / 65535) * Math.PI * 2;
      const w = 0.9 + ((tree.rot[t] * 7) % 100) / 400;
      const c = Math.cos(rot);
      const sn = Math.sin(rot);
      const o = k * 16;
      if (lod === 0) {
        m[o] = c * s * w;
        m[o + 1] = 0;
        m[o + 2] = -sn * s * w;
        m[o + 3] = 0;
        m[o + 4] = 0;
        m[o + 5] = s;
        m[o + 6] = 0;
        m[o + 7] = 0;
        m[o + 8] = sn * s * w;
        m[o + 9] = 0;
        m[o + 10] = c * s * w;
        m[o + 11] = 0;
        m[o + 12] = x;
        m[o + 13] = y - 0.15;
        m[o + 14] = z;
        m[o + 15] = 1;
      } else {
        const [rx, ry, cy] = S.far;
        m[o] = c * rx * s * w;
        m[o + 1] = 0;
        m[o + 2] = -sn * rx * s * w;
        m[o + 3] = 0;
        m[o + 4] = 0;
        m[o + 5] = ry * s;
        m[o + 6] = 0;
        m[o + 7] = 0;
        m[o + 8] = sn * rx * s * w;
        m[o + 9] = 0;
        m[o + 10] = c * rx * s * w;
        m[o + 11] = 0;
        m[o + 12] = x;
        m[o + 13] = y + cy * s;
        m[o + 14] = z;
        m[o + 15] = 1;
      }
      const v = ((tree.rot[t] * 13) % 255) / 255;
      col[k * 3] = S.c0[0] + (S.c1[0] - S.c0[0]) * v;
      col[k * 3 + 1] = S.c0[1] + (S.c1[1] - S.c0[1]) * v;
      col[k * 3 + 2] = S.c0[2] + (S.c1[2] - S.c0[2]) * v;
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
    mesh.computeBoundingSphere();
    mesh.castShadow = lod === 0;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    if (lod === 1) mesh.layers.set(LAYER_NO_REFLECT);
    return mesh;
  };

  const build = (fi: number, lod: 0 | 1): Entry => {
    const idx = tileIndex[fi];
    const meshes: THREE.InstancedMesh[] = [];
    if (lod === 0) {
      const by: number[][] = [[], [], [], [], []];
      for (let k = 0; k < idx.length; k++) by[tree.species[idx[k]]].push(idx[k]);
      for (let sp = 0; sp < 5; sp++) if (by[sp].length) meshes.push(makeInstanced(geoNear[sp], matNear, by[sp], sp, 0));
    } else {
      const blob: number[] = [];
      const cone: number[] = [];
      for (let k = 0; k < idx.length; k++) (tree.species[idx[k]] === 4 ? cone : blob).push(idx[k]);
      if (blob.length) {
        const by: number[][] = [[], [], [], []];
        for (const t of blob) by[tree.species[t]].push(t);
        for (let sp = 0; sp < 4; sp++) if (by[sp].length) meshes.push(makeInstanced(geoFar[0], matFar, by[sp], sp, 1));
      }
      if (cone.length) meshes.push(makeInstanced(geoFar[1], matFar, cone, 4, 1));
    }
    return { lod, meshes, instances: idx.length, used: 0 };
  };

  const state = new Int8Array(NT * NT).fill(-1);
  const cache = new Map<number, Entry>();
  let frame = 0;
  let lastX = Infinity;
  let lastZ = Infinity;
  let lastNear = -1;
  let lastFar = -1;
  const pending: { fi: number; lod: 0 | 1; d: number }[] = [];

  const show = (fi: number, lod: 0 | 1): void => {
    const key = fi * 2 + lod;
    let e = cache.get(key);
    if (!e) {
      e = build(fi, lod);
      cache.set(key, e);
    }
    e.used = frame;
    for (const m of e.meshes) group.add(m);
    state[fi] = lod;
  };
  const hide = (fi: number, lod: 0 | 1): void => {
    const e = cache.get(fi * 2 + lod);
    if (e) for (const m of e.meshes) group.remove(m);
    state[fi] = -1;
  };

  return {
    group,
    update(focus: THREE.Vector3, quality: QualitySettings, viewDist = 0) {
      frame++;
      const moved = Math.hypot(focus.x - lastX, focus.z - lastZ) > 12;
      if (moved || quality.treeNear !== lastNear || quality.treeFar !== lastFar || pending.length) {
        lastX = focus.x;
        lastZ = focus.z;
        lastNear = quality.treeNear;
        lastFar = quality.treeFar;
        const r0 = quality.treeNear + TILE * 0.71;
        // 俯瞰时把低模半径随视距放大（上限 2600 m），避免中远景山林只见着色不见树
        const r1 = Math.max(quality.treeFar, Math.min(2600, viewDist * 0.85)) + TILE * 0.71;
        const ci = Math.floor((focus.x + HALF) / TILE);
        const cj = Math.floor((focus.z + HALF) / TILE);
        const span = Math.ceil(r1 / TILE) + 1;
        for (let j = Math.max(0, cj - span); j <= Math.min(NT - 1, cj + span); j++) {
          for (let i = Math.max(0, ci - span); i <= Math.min(NT - 1, ci + span); i++) {
            const fi = j * NT + i;
            if (!tileIndex[fi].length) continue;
            const dx = -HALF + (i + 0.5) * TILE - focus.x;
            const dz = -HALF + (j + 0.5) * TILE - focus.z;
            const d = Math.hypot(dx, dz);
            const lod: 0 | 1 = d < r0 ? 0 : 1;
            if (d >= r1) {
              if (state[fi] >= 0) hide(fi, state[fi] as 0 | 1);
              continue;
            }
            if (state[fi] === lod) continue;
            if (!pending.some((p) => p.fi === fi)) pending.push({ fi, lod, d });
          }
        }
        pending.sort((a, b) => a.d - b.d);
      }
      let budget = frame < 3 ? 60 : 4;
      while (pending.length && budget > 0) {
        const p = pending.shift()!;
        if (state[p.fi] >= 0) hide(p.fi, state[p.fi] as 0 | 1);
        show(p.fi, p.lod);
        budget--;
      }
      if (cache.size > 260) {
        const active = new Set<number>();
        for (let f = 0; f < state.length; f++) if (state[f] >= 0) active.add(f * 2 + state[f]);
        const stale = [...cache.entries()].filter(([k]) => !active.has(k)).sort((a, b) => a[1].used - b[1].used);
        for (let k = 0; k < stale.length && cache.size > 180; k++) {
          for (const m of stale[k][1].meshes) m.dispose();
          cache.delete(stale[k][0]);
        }
      }
    },
    stats() {
      let near = 0;
      let far = 0;
      let instances = 0;
      for (const e of cache.values()) {
        if (e.lod === 0) near++;
        else far++;
        instances += e.instances;
      }
      return { near, far, instances };
    },
  };
}
