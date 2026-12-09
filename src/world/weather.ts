import * as THREE from 'three';
import { LAYER_NO_REFLECT } from '../config';
import { U } from './uniforms';

const BOX = new THREE.Vector3(170, 120, 170);

const RAIN_VERT = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform vec3 uCam;
attribute vec3 aSeed;
attribute float aEnd;
varying float vAlpha;
void main() {
  vec3 box = vec3(${BOX.x.toFixed(1)}, ${BOX.y.toFixed(1)}, ${BOX.z.toFixed(1)});
  vec3 vel = vec3(uWind * 3.0, -42.0, uWind * 1.5);
  vec3 base = aSeed * box + vel * uTime;
  vec3 rel = mod(base - uCam, box) - box * 0.5;
  vec3 p = uCam + rel + normalize(vel) * aEnd * 1.7;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = (1.0 - aEnd * 0.85) * smoothstep(85.0, 20.0, -mv.z) * smoothstep(1.0, 4.0, -mv.z);
}
`;
const RAIN_FRAG = /* glsl */ `
uniform float uRain;
varying float vAlpha;
void main() {
  gl_FragColor = vec4(0.78, 0.83, 0.88, 0.3 * uRain * vAlpha);
}
`;

const SNOW_VERT = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform vec3 uCam;
attribute vec3 aSeed;
varying float vAlpha;
void main() {
  vec3 box = vec3(${BOX.x.toFixed(1)}, ${BOX.y.toFixed(1)}, ${BOX.z.toFixed(1)});
  vec3 vel = vec3(uWind * 2.0, -4.5, uWind * 1.0);
  vec3 base = aSeed * box + vel * uTime;
  base.x += sin(uTime * 0.7 + aSeed.y * 40.0) * 1.5;
  base.z += cos(uTime * 0.5 + aSeed.x * 40.0) * 1.5;
  vec3 rel = mod(base - uCam, box) - box * 0.5;
  vec3 p = uCam + rel;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(240.0 / -mv.z, 1.0, 7.0);
  vAlpha = smoothstep(85.0, 15.0, -mv.z) * smoothstep(1.0, 4.0, -mv.z);
}
`;
const SNOW_FRAG = /* glsl */ `
uniform float uSnow;
varying float vAlpha;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.15, length(q));
  gl_FragColor = vec4(0.95, 0.97, 1.0, 0.85 * a * uSnow * vAlpha);
}
`;

export interface Precipitation {
  group: THREE.Group;
  update(camera: THREE.Camera): void;
}

export function createPrecipitation(): Precipitation {
  const group = new THREE.Group();
  group.name = 'precipitation';
  const uCam = { value: new THREE.Vector3() };

  const mkSeeds = (n: number) => {
    const a = new Float32Array(n * 3);
    for (let i = 0; i < a.length; i++) a[i] = Math.random();
    return a;
  };

  // 雨：线段
  const RN = 9000;
  const rSeed = mkSeeds(RN);
  const rPos = new Float32Array(RN * 2 * 3);
  const rSeed2 = new Float32Array(RN * 2 * 3);
  const rEnd = new Float32Array(RN * 2);
  for (let i = 0; i < RN; i++) {
    for (let c = 0; c < 3; c++) {
      rSeed2[i * 6 + c] = rSeed[i * 3 + c];
      rSeed2[i * 6 + 3 + c] = rSeed[i * 3 + c];
    }
    rEnd[i * 2 + 1] = 1;
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
  rg.setAttribute('aSeed', new THREE.BufferAttribute(rSeed2, 3));
  rg.setAttribute('aEnd', new THREE.BufferAttribute(rEnd, 1));
  const rain = new THREE.LineSegments(rg, new THREE.ShaderMaterial({ uniforms: { uTime: U.uTime, uWind: U.uWind, uRain: U.uRain, uCam }, vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG, transparent: true, depthWrite: false }));
  rain.frustumCulled = false;
  rain.layers.set(LAYER_NO_REFLECT);
  group.add(rain);

  // 雪：点
  const SN = 14000;
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SN * 3), 3));
  sg.setAttribute('aSeed', new THREE.BufferAttribute(mkSeeds(SN), 3));
  const snow = new THREE.Points(sg, new THREE.ShaderMaterial({ uniforms: { uTime: U.uTime, uWind: U.uWind, uSnow: U.uSnow, uCam }, vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false }));
  snow.frustumCulled = false;
  snow.layers.set(LAYER_NO_REFLECT);
  group.add(snow);

  return {
    group,
    update(camera: THREE.Camera) {
      uCam.value.copy(camera.position);
      rain.visible = U.uRain.value > 0.01;
      snow.visible = U.uSnow.value > 0.01;
    },
  };
}
