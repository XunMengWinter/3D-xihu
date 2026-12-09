import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { LAYER_NO_REFLECT } from '../config';
import type { QualitySettings } from '../config';
import type { WorldData } from '../data/loader';
import type { HeightField } from './heightfield';
import { U } from './uniforms';
import { EDGE_MAIN, EDGE_SKY_PARS, EDGE_UNIFORMS, GLSL_NOISE } from './materials';

const VERT = /* glsl */ `
uniform mat4 textureMatrix;
varying vec4 vUvR;
varying vec3 vWPos;
#include <common>
#include <fog_pars_vertex>
void main() {
  vUvR = textureMatrix * vec4(position, 1.0);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWPos = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

/**
 * 方向波分量：[方向x, 方向z, 波数 (2π/波长), 坡度振幅, 角速度, 初相]
 * 方向分散、波数互不成整数比，叠加后不会形成规则的干涉晶格。
 */
const WAVES: readonly [number, number, number, number, number, number][] = [
  [0.8, 0.6, 0.31, 0.02, 0.8, 0.0],
  [0.97, -0.26, 0.47, 0.017, 0.95, 3.3],
  [-0.5, 0.866, 0.73, 0.018, 1.2, 1.7],
  [-0.71, 0.71, 1.17, 0.014, 1.5, 0.9],
  [0.2, -0.98, 1.6, 0.016, 1.8, 4.1],
  [0.44, 0.9, 2.4, 0.011, 2.1, 2.2],
  [-0.9, -0.44, 3.3, 0.012, 2.5, 2.6],
  [0.6, 0.8, 7.1, 0.008, 3.3, 5.3],
];

/** 各向同性细波（梯度噪声）：[尺度 (1/米), 坡度振幅, 漂移速度 x, 漂移速度 z] */
const RIPPLES: readonly [number, number, number, number][] = [
  [0.085, 0.022, 1.1, 0.65],
  [0.21, 0.03, -0.55, 0.75],
  [0.55, 0.036, 0.35, -0.6],
  [1.5, 0.04, -0.4, -0.3],
];

/** 全部波分量的坡度方差之和：被过滤掉的细节按它折算成高光宽度。 */
const SLOPE_VAR = 0.5 * [...WAVES.map((w) => w[3] ** 2), ...RIPPLES.map((r) => r[1] ** 2)].reduce((a, b) => a + b, 0);

const f4 = (x: number): string => x.toFixed(4);
const WAVE_CALLS = WAVES.map(([dx, dz, k, a, sp, ph]) =>
  `  r = wave(w, jx, jy, vec2(${f4(dx)}, ${f4(dz)}), ${f4(k)}, ${f4(a)}, ${f4(sp)}, ${f4(ph)}, t, px); g += r.xy; lost += r.z;`,
).join('\n');
const RIPPLE_CALLS = RIPPLES.map(([s, a, vx, vz]) =>
  `  r = ripple(p, ${f4(s)}, ${f4(a)}, vec2(${f4(vx)}, ${f4(vz)}), t, px); g += r.xy; lost += r.z;`,
).join('\n');

const FRAG = /* glsl */ `
uniform vec3 color;
uniform sampler2D tDiffuse;
uniform sampler2D uSdf;
uniform vec4 uPatchRect;
uniform float uSdfRange;
uniform float uTime;
uniform float uRain;
uniform float uSnow;
uniform float uWind;
uniform float uRefl;
uniform float uDay;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uDeep;
uniform vec3 uShallow;
varying vec4 vUvR;
varying vec3 vWPos;
#include <common>
#include <fog_pars_fragment>
${GLSL_NOISE}
${EDGE_SKY_PARS}

// 带解析梯度的值噪声：x = 值，yz = 对 p 的梯度
vec3 vnoised(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;
  return vec3(a + k1 * u.x + k2 * u.y + k3 * u.x * u.y, du * vec2(k1 + k3 * u.y, k2 + k3 * u.x));
}

// 一条方向波。w 为扭曲后的坐标，jx / jy 为扭曲的雅可比（坡度方向随之偏转）。
// 返回 (坡度, 被像素尺寸过滤掉的坡度方差)
vec3 wave(vec2 w, vec2 jx, vec2 jy, vec2 d, float k, float a, float sp, float ph, float t, float px) {
  float f = 1.0 - smoothstep(0.3, 1.2, k * px * 1.35);
  float c = a * f * cos(dot(w, d) * k + t * sp + ph);
  return vec3((d + d.x * jx + d.y * jy) * c, 0.5 * a * a * (1.0 - f * f));
}

// 一层各向同性细波：梯度噪声沿固定方向漂移，尺度小于像素覆盖尺寸时被过滤。
vec3 ripple(vec2 p, float s, float a, vec2 flow, float t, float px) {
  float f = 1.0 - smoothstep(0.2, 0.8, s * px);
  return vec3(vnoised(p * s + flow * (s * t)).yz * (a * f), 0.5 * a * a * (1.0 - f * f));
}

void main() {
  vec2 p = vWPos.xz;
  float t = uTime;
  vec2 uvS = (p - uPatchRect.xy) * uPatchRect.zw;
  float inPatch = step(0.0, uvS.x) * step(uvS.x, 1.0) * step(0.0, uvS.y) * step(uvS.y, 1.0);
  float sd = mix(-30.0, (texture2D(uSdf, uvS).r * 2.0 - 1.0) * uSdfRange, inPatch);
  float depth = clamp(-sd / 16.0, 0.0, 1.0);

  // 像素在水面上的覆盖尺寸（米）：比它细的波纹被过滤并折算进高光宽度，远处不再出现规则条纹
  float px = max(length(dFdx(p)), length(dFdy(p)));

  // 风斑：低频噪声决定各处波纹强弱（缓慢漂移），近岸浅水更平静
  float gust = vnoise(p * 0.0023 + vec2(t * 0.021, t * 0.013)) * 0.62 + vnoise(p * 0.0081 - vec2(t * 0.034, -t * 0.022)) * 0.38;
  float ruff = smoothstep(0.25, 0.78, gust);
  float amp = mix(0.28, 1.3, ruff) * mix(0.5, 1.0, smoothstep(0.0, 7.0, -sd)) * uWind;

  // 相位扭曲：波峰线弯曲、间距疏密不均，不再是贯穿全湖的平行直线
  vec3 w1 = vnoised(p * 0.0125 + 3.7);
  vec3 w2 = vnoised(p * 0.0125 + 61.3);
  vec3 w3 = vnoised(p * 0.045 + 11.9);
  vec3 w4 = vnoised(p * 0.045 + 87.1);
  vec2 w = p + (vec2(w1.x, w2.x) - 0.5) * 34.0 + (vec2(w3.x, w4.x) - 0.5) * 7.0;
  vec2 jx = w1.yz * 0.425 + w3.yz * 0.315;
  vec2 jy = w2.yz * 0.425 + w4.yz * 0.315;

  vec2 g = vec2(0.0);
  float lost = 0.0;
  vec3 r;
${WAVE_CALLS}
${RIPPLE_CALLS}
  g += (vec2(vnoise(p * 9.0 + vec2(t * 6.0, -t * 5.0)), vnoise(p * 9.0 + 31.0 - vec2(t * 5.0, t * 6.0))) - 0.5) * 0.12 * uRain * (1.0 - smoothstep(0.3, 1.0, 9.0 * px));
  g *= amp;
  lost *= amp * amp;

  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 toCam = cameraPosition - vWPos;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  float calm = smoothstep(600.0, 4000.0, dist);
  N = normalize(mix(N, vec3(0.0, 1.0, 0.0), calm));
  float ndv = max(dot(N, V), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 1.0, depth));
  // 大尺度明暗变化（风斑），避免湖面颜色过于均匀
  body *= 0.86 + 0.28 * vnoise(p * 0.0035 + vec2(t * 0.012, t * 0.008));
  // 被风搅动的水面略亮，平静处更深更镜面
  body *= mix(0.92, 1.07, ruff);
  vec3 refl = uSkyColor;
  if (uRefl > 0.5) {
    vec4 uvp = vUvR;
    uvp.xy += N.xz * 0.06 * uvp.w;
    refl = texture2DProj(tDiffuse, uvp).rgb;
  }
  vec3 col = mix(body, refl, fres * mix(0.6, 1.0, uRefl));

  // 太阳高光：按坡度方差展宽的 Beckmann 瓣（σ² = 0.0031 时峰值与原 pow(ndh, 320) × 2.5 相同）。
  // 远处被过滤的细节表现为一条宽而柔的波光带，而不是规则细条纹
  vec3 H = normalize(uSunDir + V);
  float ndh = max(dot(N, H), 1e-3);
  float t2 = (1.0 - ndh * ndh) / (ndh * ndh);
  float kept = max(${f4(SLOPE_VAR)} * amp * amp - lost, 0.0);
  float sig2 = 0.0031 + lost + kept * (1.0 - (1.0 - calm) * (1.0 - calm));
  float spec = 0.0243 / (3.14159 * sig2) * exp(-t2 / (2.0 * sig2)) + 0.12 * pow(ndh, 40.0);
  col += uSunColor * spec * (1.0 - uRain * 0.8) * (1.0 - uSnow * 0.7);
  float foam = smoothstep(-1.6, 0.0, sd) * (0.45 + 0.55 * vnoise(p * 2.5 + t * 0.3));
  col = mix(col, vec3(0.75, 0.8, 0.8), foam * 0.35 * inPatch * (0.08 + 0.92 * uDay));
  col = mix(col, vec3(0.72, 0.76, 0.8), uSnow * 0.1);
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
  ${EDGE_MAIN}
}
`;

const SHARED = ['uTime', 'uRain', 'uSnow', 'uWind', 'uSunDir', 'uSunColor', 'uSkyColor', 'uSdf', 'uPatchRect', 'uSdfRange'] as const;

export interface WaterSystem {
  group: THREE.Group;
  lake: Reflector | null;
  uniforms: Record<string, THREE.IUniform>;
  setReflection(scale: number, width: number, height: number): void;
}

function lakeUniforms(): Record<string, THREE.IUniform> {
  return {
    color: { value: new THREE.Color(0xffffff) },
    tDiffuse: { value: null },
    textureMatrix: { value: new THREE.Matrix4() },
    uSdf: { value: null },
    uPatchRect: { value: new THREE.Vector4() },
    uSdfRange: { value: 40 },
    uTime: { value: 0 },
    uRain: { value: 0 },
    uSnow: { value: 0 },
    uWind: { value: 1 },
    uRefl: { value: 1 },
    uSunDir: { value: new THREE.Vector3() },
    uSunColor: { value: new THREE.Color() },
    uSkyColor: { value: new THREE.Color() },
    uDeep: { value: new THREE.Color(0x1c3a44) },
    uShallow: { value: new THREE.Color(0x3a6a5c) },
    ...EDGE_UNIFORMS,
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
  };
}

function linkShared(uniforms: Record<string, THREE.IUniform>): void {
  for (const k of SHARED) uniforms[k] = (U as Record<string, THREE.IUniform>)[k];
}

export function createWater(data: WorldData, hf: HeightField, quality: QualitySettings, camera: THREE.Camera, width: number, height: number): WaterSystem {
  const group = new THREE.Group();
  group.name = 'water';
  const p = data.meta.patch;
  const uniforms = lakeUniforms();
  linkShared(uniforms);

  let lake: Reflector | null = null;
  if (quality.reflection > 0) {
    const geo = new THREE.PlaneGeometry(p.x1 - p.x0, p.z1 - p.z0);
    lake = new Reflector(geo, {
      textureWidth: Math.max(64, Math.round(width * quality.reflection)),
      textureHeight: Math.max(64, Math.round(height * quality.reflection)),
      clipBias: 0.003,
      multisample: 0,
      shader: { name: 'LakeWater', uniforms, vertexShader: VERT, fragmentShader: FRAG },
    });
    const mat = lake.material as THREE.ShaderMaterial;
    mat.fog = true;
    // Reflector 会克隆 uniforms；重新共享全部引用，环境更新才能作用到湖面
    for (const k of Object.keys(uniforms)) mat.uniforms[k] = uniforms[k];
    mat.uniforms.uRefl.value = 1;
    lake.rotation.x = -Math.PI / 2;
    lake.position.set((p.x0 + p.x1) / 2, data.meta.waterLevel, (p.z0 + p.z1) / 2);
    lake.updateMatrixWorld(true);
    lake.getReflectionCamera(camera).layers.set(0);
    group.add(lake);
  } else {
    const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, fog: true });
    mat.uniforms.uRefl.value = 0;
    const geo = new THREE.PlaneGeometry(p.x1 - p.x0, p.z1 - p.z0);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((p.x0 + p.x1) / 2, data.meta.waterLevel, (p.z0 + p.z1) / 2);
    mesh.updateMatrixWorld(true);
    group.add(mesh);
  }

  // 非西湖水体：河流、池塘、钱塘江（贴地水面片）与河道线（贴地带）
  const pos: number[] = [];
  const idx: number[] = [];
  for (const item of data.water) {
    if (item.kind === 2) {
      const ring = item.rings[0];
      const n = ring.length / 2;
      if (n < 2) continue;
      let prevL = -1;
      let prevR = -1;
      let acc = 0;
      const base = pos.length / 3;
      const push = (x: number, z: number, tx: number, tz: number) => {
        const hw = item.width / 2;
        const y = hf.heightAt(x, z) + 0.14;
        pos.push(x - tz * hw, y, z + tx * hw, x + tz * hw, y, z - tx * hw);
        return [pos.length / 3 - 2, pos.length / 3 - 1];
      };
      for (let i = 0; i < n; i++) {
        const x = ring[i * 2];
        const z = ring[i * 2 + 1];
        const i0 = Math.max(0, i - 1);
        const i1 = Math.min(n - 1, i + 1);
        let tx = ring[i1 * 2] - ring[i0 * 2];
        let tz = ring[i1 * 2 + 1] - ring[i0 * 2 + 1];
        const l = Math.hypot(tx, tz) || 1;
        tx /= l;
        tz /= l;
        if (i > 0) acc += Math.hypot(x - ring[(i - 1) * 2], z - ring[(i - 1) * 2 + 1]);
        if (i > 0 && i < n - 1 && acc < 8) continue;
        acc = 0;
        const [l0, r0] = push(x, z, tx, tz);
        if (prevL >= 0) idx.push(prevL, prevR, l0, prevR, r0, l0);
        prevL = l0;
        prevR = r0;
      }
      void base;
      continue;
    }
    const contour = Array.from({ length: item.rings[0].length / 2 }, (_, i) => new THREE.Vector2(item.rings[0][i * 2], item.rings[0][i * 2 + 1]));
    const holes = item.rings.slice(1).map((r) => Array.from({ length: r.length / 2 }, (_, i) => new THREE.Vector2(r[i * 2], r[i * 2 + 1])));
    if (contour.length < 3) continue;
    let faces: number[][];
    try {
      faces = THREE.ShapeUtils.triangulateShape(contour, holes);
    } catch {
      continue;
    }
    const base = pos.length / 3;
    for (const v of contour) pos.push(v.x, item.level, v.y);
    for (const h of holes) for (const v of h) pos.push(v.x, item.level, v.y);
    for (const f of faces) idx.push(base + f[0], base + f[1], base + f[2]);
  }
  if (idx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const u2 = lakeUniforms();
    linkShared(u2);
    u2.uDeep = uniforms.uDeep;
    u2.uShallow = uniforms.uShallow;
    const mat = new THREE.ShaderMaterial({ uniforms: u2, vertexShader: VERT, fragmentShader: FRAG, fog: true, side: THREE.DoubleSide });
    mat.uniforms.uRefl.value = 0;
    const mesh = new THREE.Mesh(g, mat);
    mesh.layers.set(LAYER_NO_REFLECT);
    mesh.frustumCulled = false;
    mesh.name = 'water-decals';
    group.add(mesh);
  }

  return {
    group,
    lake,
    uniforms,
    setReflection(scale: number, w: number, h: number) {
      if (!lake) return;
      const rt = lake.getRenderTarget();
      rt.setSize(Math.max(64, Math.round(w * scale)), Math.max(64, Math.round(h * scale)));
      (lake.material as THREE.ShaderMaterial).uniforms.uRefl.value = scale > 0 ? 1 : 0;
      lake.visible = scale > 0;
    },
  };
}
