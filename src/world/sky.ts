import * as THREE from 'three';
import { U } from './uniforms';
import { GLSL_NOISE } from './materials';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uMoonDir;
uniform vec3 uCloudColor;
uniform float uSunDisc;
uniform float uMoon;
uniform float uStars;
uniform float uCloud;
uniform float uTime;
varying vec3 vDir;
${GLSL_NOISE}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.42));
  col = mix(col, uGround, smoothstep(0.0, -0.12, h));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 6.0) * 0.18 + pow(sd, 48.0) * 0.5) * (1.0 - uCloud * 0.7);
  col += uSunColor * smoothstep(0.99955, 0.99985, sd) * uSunDisc;
  float md = max(dot(d, uMoonDir), 0.0);
  col += vec3(0.75, 0.82, 1.0) * (smoothstep(0.9993, 0.9997, md) * 1.6 + pow(md, 200.0) * 0.25) * uMoon;
  if (uStars > 0.01 && h > 0.0) {
    vec3 sp = d * 220.0;
    vec3 cell = floor(sp);
    vec3 f = fract(sp) - 0.5;
    float rnd = hash13(cell);
    float star = step(0.9965, rnd) * smoothstep(0.35, 0.0, length(f));
    col += vec3(star) * uStars * (0.6 + 0.4 * sin(uTime * 2.0 + rnd * 100.0)) * smoothstep(0.0, 0.25, h);
  }
  if (uCloud > 0.01 && h > 0.02) {
    vec2 cuv = d.xz / (h + 0.18) * 1.3 + vec2(uTime * 0.006, uTime * 0.003);
    float c = fbm2(cuv);
    float cover = smoothstep(1.0 - uCloud * 0.95, 1.15 - uCloud * 0.6, c + 0.25);
    vec3 cc = mix(uCloudColor, uCloudColor * 0.55, smoothstep(0.3, 0.9, c));
    col = mix(col, cc, cover * smoothstep(0.02, 0.2, h));
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

export interface Sky {
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
}

export function createSky(): Sky {
  const uniforms: Record<string, THREE.IUniform> = {
    uZenith: U.uZenith,
    uHorizon: U.uHorizon,
    uGround: U.uGround,
    uSunDir: U.uSunDir,
    uSunColor: U.uSkySun,
    uMoonDir: { value: new THREE.Vector3(0.35, 0.5, -0.6).normalize() },
    uCloudColor: { value: new THREE.Color(0xffffff) },
    uSunDisc: { value: 20 },
    uMoon: { value: 0 },
    uStars: { value: 0 },
    uCloud: U.uCloudAmt,
    uTime: U.uTime,
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  mesh.scale.setScalar(20000);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.name = 'sky';
  return { mesh, uniforms };
}
