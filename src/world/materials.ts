import * as THREE from 'three';
import { HALF } from '../config';
import { U } from './uniforms';

export const GLSL_NOISE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p) {
  return 0.5 * vnoise(p) + 0.25 * vnoise(p * 2.03 + 17.0) + 0.125 * vnoise(p * 4.01 + 5.0);
}
`;

export interface Inject {
  uniforms?: Record<string, THREE.IUniform>;
  vertexPars?: string;
  /** 在 begin_vertex 之后执行，可修改 transformed（实例局部坐标）。 */
  vertexTransform?: string;
  vertexMain?: string;
  fragmentPars?: string;
  fragmentColor?: string;
  fragmentRoughness?: string;
  fragmentEmissive?: string;
}

const WORLD_VARYINGS_V = /* glsl */ `
varying vec3 vWPos;
varying vec3 vWNormal;
`;
const WORLD_VARYINGS_F = /* glsl */ `
varying vec3 vWPos;
varying vec3 vWNormal;
`;
const WORLD_MAIN_V = /* glsl */ `
{
  vec4 wp4 = vec4(transformed, 1.0);
  vec3 wn3 = objectNormal;
  #ifdef USE_INSTANCING
    wp4 = instanceMatrix * wp4;
    wn3 = mat3(instanceMatrix) * wn3;
  #endif
  wp4 = modelMatrix * wp4;
  vWPos = wp4.xyz;
  vWNormal = normalize(mat3(modelMatrix) * wn3);
}
`;

export const EDGE_SKY_PARS = /* glsl */ `
uniform vec3 uZenithC;
uniform vec3 uHorizonC;
uniform vec3 uGroundC;
uniform vec3 uSkySun;
uniform float uCloudAmt;
const float HALF_EDGE = ${HALF.toFixed(1)};
`;
const EDGE_PARS = 'uniform vec3 uSunDir;\n' + EDGE_SKY_PARS;

/** 世界边界附近把片元颜色融入该视线方向的天空颜色，消除地形边缘的锯齿天际线。 */
export const EDGE_MAIN = /* glsl */ `
{
  float edge = smoothstep(HALF_EDGE - 1100.0, HALF_EDGE - 80.0, max(abs(vWPos.x), abs(vWPos.z)));
  if (edge > 0.0) {
    vec3 vd = normalize(vWPos - cameraPosition);
    vec3 sc = mix(uHorizonC, uZenithC, pow(clamp(vd.y, 0.0, 1.0), 0.42));
    sc = mix(sc, uGroundC, smoothstep(0.0, -0.12, vd.y));
    float sdot = max(dot(vd, uSunDir), 0.0);
    sc += uSkySun * (pow(sdot, 6.0) * 0.18 + pow(sdot, 48.0) * 0.5) * (1.0 - uCloudAmt * 0.7);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, sc, edge);
  }
}
`;

export const EDGE_UNIFORMS: Record<string, THREE.IUniform> = {
  uSunDir: U.uSunDir,
  uZenithC: U.uZenith,
  uHorizonC: U.uHorizon,
  uGroundC: U.uGround,
  uSkySun: U.uSkySun,
  uCloudAmt: U.uCloudAmt,
};

/**
 * 给 MeshStandardMaterial 注入世界坐标 varying、自定义片段逻辑与世界边缘淡出。
 * key 必须唯一（three 用它区分程序缓存）。
 */
export function inject(material: THREE.MeshStandardMaterial, inj: Inject, key: string): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, inj.uniforms || {}, EDGE_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WORLD_VARYINGS_V + (inj.vertexPars || ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (inj.vertexTransform || ''))
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + WORLD_MAIN_V + (inj.vertexMain || ''));
    let fs = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + WORLD_VARYINGS_F + EDGE_PARS + (inj.fragmentPars || ''))
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (inj.fragmentColor || ''));
    if (inj.fragmentRoughness) fs = fs.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + inj.fragmentRoughness);
    if (inj.fragmentEmissive) fs = fs.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + inj.fragmentEmissive);
    fs = fs.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + EDGE_MAIN);
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => key;
}

export interface LitOptions {
  key: string;
  roughness?: number;
  metalness?: number;
  /** 积雪系数 0..1 */
  snow?: number;
  /** 湿润系数 0..1 */
  wet?: number;
  /** 表面噪声强度 */
  noise?: number;
  /** >0 时启用 aGlow 顶点属性的夜间自发光，数值即强度 */
  glow?: number;
  side?: THREE.Side;
}

/** 通用写实材质：顶点色 + 噪声 + 积雪/湿润 + 可选夜间自发光。 */
export function createLitMaterial(o: LitOptions): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: o.roughness ?? 0.85, metalness: o.metalness ?? 0, vertexColors: true, side: o.side ?? THREE.FrontSide });
  const snow = (o.snow ?? 1).toFixed(3);
  const wet = (o.wet ?? 1).toFixed(3);
  const noise = (o.noise ?? 0).toFixed(3);
  const glow = o.glow ?? 0;
  inject(
    m,
    {
      uniforms: { uSnow: U.uSnow, uWet: U.uWet, uNight: U.uNight },
      vertexPars: glow > 0 ? 'attribute float aGlow;\nvarying float vGlow;' : '',
      vertexMain: glow > 0 ? 'vGlow = aGlow;' : '',
      fragmentPars: 'uniform float uSnow;\nuniform float uWet;\nuniform float uNight;\n' + (glow > 0 ? 'varying float vGlow;\n' : '') + GLSL_NOISE,
      fragmentColor: `
float sn = uSnow * ${snow} * smoothstep(0.3, 0.75, normalize(vWNormal).y);
diffuseColor.rgb *= 1.0 + ${noise} * (vnoise(vWPos.xz * 0.9 + vWPos.y * 0.7) - 0.5);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.93), sn);
diffuseColor.rgb *= 1.0 - uWet * ${wet} * 0.3;
`,
      fragmentRoughness: `roughnessFactor = mix(roughnessFactor, 0.35, uWet * ${wet} * 0.7);
roughnessFactor = mix(roughnessFactor, 0.9, sn);`,
      fragmentEmissive: glow > 0 ? `totalEmissiveRadiance += diffuseColor.rgb * vGlow * uNight * ${glow.toFixed(2)};` : '',
    },
    o.key,
  );
  return m;
}
