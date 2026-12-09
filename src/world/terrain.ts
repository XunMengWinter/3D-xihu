import * as THREE from 'three';
import { W, HALF, CELL, COARSE_CELL, CS } from '../config';
import type { QualitySettings } from '../config';
import type { WorldData } from '../data/loader';
import { U } from './uniforms';
import { inject, GLSL_NOISE } from './materials';

export function setupTerrainTextures(data: WorldData, maxAniso: number): void {
  const lc = new THREE.DataTexture(new Uint8Array(data.landcover.buffer), data.landcoverSize, data.landcoverSize, THREE.RGBAFormat, THREE.UnsignedByteType);
  lc.magFilter = THREE.LinearFilter;
  lc.minFilter = THREE.LinearMipmapLinearFilter;
  lc.generateMipmaps = true;
  lc.anisotropy = Math.min(4, maxAniso);
  lc.needsUpdate = true;
  U.uLandcover.value = lc;

  const sdf = new THREE.DataTexture(data.sdf, data.sdfSize, data.sdfSize, THREE.RedFormat, THREE.UnsignedByteType);
  sdf.magFilter = THREE.LinearFilter;
  sdf.minFilter = THREE.LinearFilter;
  sdf.generateMipmaps = false;
  sdf.needsUpdate = true;
  U.uSdf.value = sdf;

  const p = data.meta.patch;
  U.uPatchRect.value.set(p.x0, p.z0, 1 / (p.x1 - p.x0), 1 / (p.z1 - p.z0));
  U.uSdfRange.value = data.meta.sdf.range;
  U.uWaterLevel.value = data.meta.waterLevel;
}

const FRAG_PARS = /* glsl */ `
uniform sampler2D uLandcover;
uniform sampler2D uSdf;
uniform vec4 uPatchRect;
uniform float uSdfRange;
uniform float uSnow;
uniform float uWet;
const float HALF_W = ${HALF.toFixed(1)};
const float SIZE_W = ${W.size.toFixed(1)};
${GLSL_NOISE}
`;

const FRAG_COLOR = /* glsl */ `
{
  vec2 uvL = (vWPos.xz + HALF_W) / SIZE_W;
  vec4 lc = texture2D(uLandcover, uvL);
  vec3 wn = normalize(vWNormal);
  float n1 = vnoise(vWPos.xz * 0.021);
  float n2 = vnoise(vWPos.xz * 0.16);
  float n3 = vnoise(vWPos.xz * 1.1);
  float slope = 1.0 - wn.y;
  vec3 grass = mix(vec3(0.08, 0.135, 0.05), vec3(0.155, 0.215, 0.075), n1 * 0.65 + n2 * 0.35);
  vec3 soil = vec3(0.25, 0.2, 0.14);
  vec3 rock = vec3(0.3, 0.29, 0.27);
  vec3 forest = mix(vec3(0.045, 0.1, 0.035), vec3(0.09, 0.16, 0.06), n2);
  vec3 urban = mix(vec3(0.34, 0.34, 0.33), vec3(0.42, 0.41, 0.39), n3);
  vec3 col = mix(grass, soil, smoothstep(0.1, 0.3, slope + (n2 - 0.5) * 0.1));
  col = mix(col, rock, smoothstep(0.32, 0.55, slope));
  col = mix(col, forest, lc.r * 0.9);
  col = mix(col, grass * 1.2 + 0.02, lc.g * 0.45 * (1.0 - lc.r));
  col = mix(col, urban, lc.b * 0.88);
  vec2 uvS = (vWPos.xz - uPatchRect.xy) * uPatchRect.zw;
  float inPatch = step(0.0, uvS.x) * step(uvS.x, 1.0) * step(0.0, uvS.y) * step(uvS.y, 1.0);
  float sd = mix(100.0, (texture2D(uSdf, uvS).r * 2.0 - 1.0) * uSdfRange, inPatch);
  float bank = (1.0 - smoothstep(0.3, 3.2, sd)) * step(0.0, sd);
  col = mix(col, vec3(0.4, 0.39, 0.36) * (0.8 + 0.35 * n3), bank * 0.9);
  float snowMask = clamp(uSnow * smoothstep(0.3, 0.7, wn.y) * (0.7 + 0.5 * n2), 0.0, 1.0);
  col = mix(col, vec3(0.82, 0.86, 0.9), snowMask);
  col *= 1.0 - uWet * 0.22;
  diffuseColor.rgb = col;
}
`;

export function createTerrainMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0 });
  inject(
    m,
    {
      uniforms: { uLandcover: U.uLandcover, uSdf: U.uSdf, uPatchRect: U.uPatchRect, uSdfRange: U.uSdfRange, uSnow: U.uSnow, uWet: U.uWet },
      fragmentPars: FRAG_PARS,
      fragmentColor: FRAG_COLOR,
      fragmentRoughness: 'roughnessFactor = mix(roughnessFactor, 0.55, uWet * 0.5);',
    },
    'terrain',
  );
  return m;
}

function makeMesh(pos: Float32Array, nor: Float32Array, idx: Uint16Array | Uint32Array, material: THREE.Material, cast: boolean): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  mesh.castShadow = cast;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** 粗网格：全域 20.5 m，盆地矩形内挖洞。 */
function buildCoarse(data: WorldData, material: THREE.Material, group: THREE.Group): void {
  const N = W.terrainN;
  const T = data.terrain;
  const p = data.meta.patch;
  const bci0 = Math.round((p.x0 + HALF) / COARSE_CELL);
  const bci1 = Math.round((p.x1 + HALF) / COARSE_CELL);
  const bcj0 = Math.round((p.z0 + HALF) / COARSE_CELL);
  const bcj1 = Math.round((p.z1 + HALF) / COARSE_CELL);
  const CH = 64;
  const nx = CH + 1;
  for (let cz = 0; cz < CS; cz += CH) {
    for (let cx = 0; cx < CS; cx += CH) {
      const pos = new Float32Array(nx * nx * 3);
      const nor = new Float32Array(nx * nx * 3);
      for (let j = 0; j < nx; j++) {
        for (let i = 0; i < nx; i++) {
          const ci = cx + i;
          const cj = cz + j;
          const ti = ci * 2;
          const tj = cj * 2;
          const k = (j * nx + i) * 3;
          pos[k] = -HALF + ci * COARSE_CELL;
          pos[k + 1] = T[tj * N + ti] * 0.1;
          pos[k + 2] = -HALF + cj * COARSE_CELL;
          const il = Math.max(0, ti - 1);
          const ir = Math.min(N - 1, ti + 1);
          const ju = Math.max(0, tj - 1);
          const jd = Math.min(N - 1, tj + 1);
          const sx = ((T[tj * N + ir] - T[tj * N + il]) * 0.1) / ((ir - il) * CELL);
          const sz = ((T[jd * N + ti] - T[ju * N + ti]) * 0.1) / ((jd - ju) * CELL);
          const l = Math.hypot(sx, 1, sz);
          nor[k] = -sx / l;
          nor[k + 1] = 1 / l;
          nor[k + 2] = -sz / l;
        }
      }
      const idx: number[] = [];
      for (let j = 0; j < CH; j++) {
        for (let i = 0; i < CH; i++) {
          const ci = cx + i;
          const cj = cz + j;
          if (ci >= bci0 && ci + 1 <= bci1 && cj >= bcj0 && cj + 1 <= bcj1) continue;
          const a = j * nx + i;
          const b = a + 1;
          const c = a + nx;
          const d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      if (!idx.length) continue;
      group.add(makeMesh(pos, nor, new Uint16Array(idx), material, true));
    }
  }
}

/** 盆地补丁：3.42 m（高画质）/ 6.84 m（中低画质），边界与粗网格对齐。 */
function buildPatch(data: WorldData, quality: QualitySettings, material: THREE.Material, group: THREE.Group): void {
  const p = data.meta.patch;
  const s = quality.patchStride;
  const P = data.patch;
  const cellsX = Math.floor((p.w - 1) / s);
  const cellsZ = Math.floor((p.h - 1) / s);
  const CH = 96;
  for (let cz = 0; cz < cellsZ; cz += CH) {
    for (let cx = 0; cx < cellsX; cx += CH) {
      const nxc = Math.min(CH, cellsX - cx) + 1;
      const nzc = Math.min(CH, cellsZ - cz) + 1;
      const pos = new Float32Array(nxc * nzc * 3);
      const nor = new Float32Array(nxc * nzc * 3);
      for (let j = 0; j < nzc; j++) {
        for (let i = 0; i < nxc; i++) {
          const pi = (cx + i) * s;
          const pj = (cz + j) * s;
          const k = (j * nxc + i) * 3;
          pos[k] = p.x0 + pi * p.cell;
          pos[k + 1] = P[pj * p.w + pi] * 0.1;
          pos[k + 2] = p.z0 + pj * p.cell;
          const il = Math.max(0, pi - s);
          const ir = Math.min(p.w - 1, pi + s);
          const ju = Math.max(0, pj - s);
          const jd = Math.min(p.h - 1, pj + s);
          const sx = ((P[pj * p.w + ir] - P[pj * p.w + il]) * 0.1) / ((ir - il) * p.cell);
          const sz = ((P[jd * p.w + pi] - P[ju * p.w + pi]) * 0.1) / ((jd - ju) * p.cell);
          const l = Math.hypot(sx, 1, sz);
          nor[k] = -sx / l;
          nor[k + 1] = 1 / l;
          nor[k + 2] = -sz / l;
        }
      }
      const idx = new Uint16Array((nxc - 1) * (nzc - 1) * 6);
      let q = 0;
      for (let j = 0; j < nzc - 1; j++) {
        for (let i = 0; i < nxc - 1; i++) {
          const a = j * nxc + i;
          const b = a + 1;
          const c = a + nxc;
          const d = c + 1;
          idx[q++] = a;
          idx[q++] = c;
          idx[q++] = b;
          idx[q++] = b;
          idx[q++] = c;
          idx[q++] = d;
        }
      }
      group.add(makeMesh(pos, nor, idx, material, false));
    }
  }
}

export function createTerrain(data: WorldData, quality: QualitySettings): THREE.Group {
  const group = new THREE.Group();
  group.name = 'terrain';
  const material = createTerrainMaterial();
  buildCoarse(data, material, group);
  buildPatch(data, quality, material, group);
  return group;
}
