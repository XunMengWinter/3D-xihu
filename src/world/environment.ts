import * as THREE from 'three';
import { W, clamp, lerp, smoothstep } from '../config';
import { U } from './uniforms';
import type { Sky } from './sky';

export type Weather = 'clear' | 'rain' | 'snow';

interface Key {
  h: number;
  sun: number;
  sunCol: number;
  amb: number;
  ambSky: number;
  ambGround: number;
  zenith: number;
  horizon: number;
  ground: number;
  fog: number;
  fogD: number;
  cloud: number;
  cloudCol: number;
  exposure: number;
  bloom: number;
}

const k = (h: number, sun: number, sunCol: number, amb: number, ambSky: number, ambGround: number, zenith: number, horizon: number, ground: number, fog: number, fogD: number, cloud: number, cloudCol: number, exposure: number, bloom: number): Key => ({ h, sun, sunCol, amb, ambSky, ambGround, zenith, horizon, ground, fog, fogD, cloud, cloudCol, exposure, bloom });

const NIGHT = { sun: 0.3, sunCol: 0x8fa8d8, amb: 0.42, ambSky: 0x2a3a5c, ambGround: 0x141a24, zenith: 0x05070f, horizon: 0x121a2e, ground: 0x0a0e16, fog: 0x0e1422, fogD: 0.00006, cloud: 0.25, cloudCol: 0x1b2438, exposure: 1.5, bloom: 0.9 };
const KEYS: Key[] = [
  k(0, ...Object.values(NIGHT) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number]),
  k(5, ...Object.values(NIGHT) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number]),
  k(6.3, 1.4, 0xffb070, 0.6, 0x8a9cc0, 0x3a3530, 0x3c5a8c, 0xf0bc98, 0x5a5a60, 0xd8bcac, 0.00016, 0.35, 0xf0ccb8, 1.0, 0.35),
  k(9, 3.0, 0xfff2dc, 0.9, 0xa8c4e8, 0x5a5248, 0x2f6fd0, 0xb8d8f0, 0x7a8a90, 0xc4dcec, 0.00009, 0.3, 0xffffff, 0.95, 0.22),
  k(12, 3.4, 0xfffaf0, 1.0, 0xb4d0f0, 0x60584c, 0x2468cc, 0xb0d4f2, 0x7a8a90, 0xc0dcee, 0.00008, 0.3, 0xffffff, 0.92, 0.2),
  k(16, 3.0, 0xfff0d6, 0.9, 0xa8c4e8, 0x5a5248, 0x2c68c8, 0xbcd8ee, 0x7a8a90, 0xc8dcea, 0.00009, 0.32, 0xfff8ee, 0.95, 0.24),
  k(17.7, 2.1, 0xffa463, 0.72, 0x8c9cc8, 0x40342c, 0x3c5a98, 0xf6a878, 0x4a4448, 0xdcb094, 0.00013, 0.4, 0xf8bc9c, 1.0, 0.4),
  k(19, 0.35, 0xc08090, 0.42, 0x4a4a78, 0x1c1a22, 0x101834, 0x6a4a6a, 0x14141c, 0x3a3048, 0.00012, 0.3, 0x3a3050, 1.3, 0.7),
  k(21, ...Object.values(NIGHT) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number]),
  k(24, ...Object.values(NIGHT) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number]),
];

const DEG = Math.PI / 180;
const MOON_DIR = new THREE.Vector3(0.35, 0.55, -0.6).normalize();

/** 太阳方位（4 月 5 日前后）。返回高度角（弧度）。 */
export function sunDirection(hour: number, out: THREE.Vector3): number {
  const dayOfYear = 95;
  const decl = 23.44 * DEG * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
  const lat = W.lat0 * DEG;
  const H = 15 * DEG * (hour - 12);
  const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(H);
  const alt = Math.asin(clamp(sinAlt, -1, 1));
  const cosAz = (Math.sin(decl) - sinAlt * Math.sin(lat)) / (Math.cos(alt) * Math.cos(lat) + 1e-6);
  let az = Math.acos(clamp(cosAz, -1, 1));
  if (H > 0) az = 2 * Math.PI - az;
  out.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt));
  return alt;
}

export interface EnvValues {
  lightDir: THREE.Vector3;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  ambSky: THREE.Color;
  ambGround: THREE.Color;
  ambIntensity: number;
  zenith: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
  fog: THREE.Color;
  fogDensity: number;
  cloud: number;
  cloudColor: THREE.Color;
  stars: number;
  exposure: number;
  bloom: number;
  rain: number;
  snow: number;
  wet: number;
  wind: number;
  night: number;
  sunDisc: number;
  moon: number;
  waterDeep: THREE.Color;
  waterShallow: THREE.Color;
}

function blank(): EnvValues {
  return {
    lightDir: new THREE.Vector3(0, 1, 0),
    sunDir: new THREE.Vector3(0, 1, 0),
    sunColor: new THREE.Color(),
    sunIntensity: 1,
    ambSky: new THREE.Color(),
    ambGround: new THREE.Color(),
    ambIntensity: 1,
    zenith: new THREE.Color(),
    horizon: new THREE.Color(),
    ground: new THREE.Color(),
    fog: new THREE.Color(),
    fogDensity: 0.0001,
    cloud: 0.3,
    cloudColor: new THREE.Color(),
    stars: 0,
    exposure: 1,
    bloom: 0.2,
    rain: 0,
    snow: 0,
    wet: 0,
    wind: 1,
    night: 0,
    sunDisc: 20,
    moon: 0,
    waterDeep: new THREE.Color(),
    waterShallow: new THREE.Color(),
  };
}

const tmpA = new THREE.Color();
const tmpB = new THREE.Color();
function mixColor(out: THREE.Color, a: number, b: number, t: number): THREE.Color {
  tmpA.setHex(a);
  tmpB.setHex(b);
  return out.copy(tmpA).lerp(tmpB, t);
}

function compute(hour: number, weather: Weather, v: EnvValues): void {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const t = clamp((h - a.h) / (b.h - a.h), 0, 1);
  const num = (key: keyof Key) => lerp(a[key] as number, b[key] as number, t);

  const alt = sunDirection(h, v.sunDir);
  const day = smoothstep(-8 * DEG, 6 * DEG, alt);
  const sunVis = smoothstep(-1.5 * DEG, 1.5 * DEG, alt);
  const moonVis = smoothstep(-1.5 * DEG, -5 * DEG, alt);

  v.sunIntensity = num('sun') * Math.max(sunVis, moonVis);
  mixColor(v.sunColor, a.sunCol, b.sunCol, t);
  v.lightDir.copy(sunVis >= moonVis ? v.sunDir : MOON_DIR);
  if (v.lightDir.y < 0.06) v.lightDir.set(v.lightDir.x, 0.06, v.lightDir.z).normalize();
  v.ambIntensity = num('amb');
  mixColor(v.ambSky, a.ambSky, b.ambSky, t);
  mixColor(v.ambGround, a.ambGround, b.ambGround, t);
  mixColor(v.zenith, a.zenith, b.zenith, t);
  mixColor(v.horizon, a.horizon, b.horizon, t);
  mixColor(v.ground, a.ground, b.ground, t);
  mixColor(v.fog, a.fog, b.fog, t);
  v.fogDensity = num('fogD');
  v.cloud = num('cloud');
  mixColor(v.cloudColor, a.cloudCol, b.cloudCol, t);
  v.exposure = num('exposure');
  v.bloom = num('bloom');
  v.stars = smoothstep(-4 * DEG, -12 * DEG, alt) * (1 - v.cloud);
  v.night = smoothstep(3 * DEG, -5 * DEG, alt);
  v.sunDisc = 20 * sunVis * (1 - v.cloud * 0.9);
  v.moon = moonVis * (1 - v.cloud * 0.9);
  v.rain = 0;
  v.snow = 0;
  v.wet = 0;
  v.wind = 1;

  if (weather === 'rain') {
    v.sunIntensity *= 0.22;
    v.ambIntensity *= 0.8;
    mixColor(v.zenith, 0x0c1016, 0x6a7480, day);
    mixColor(v.horizon, 0x1a2026, 0x9aa4ac, day);
    mixColor(v.fog, 0x141a20, 0xa8b0b6, day);
    mixColor(v.ground, 0x0a0d10, 0x6c7478, day);
    v.fogDensity *= 3.2;
    v.cloud = 1;
    mixColor(v.cloudColor, 0x14181e, 0x7c848c, day);
    v.stars = 0;
    v.sunDisc = 0;
    v.moon = 0;
    v.rain = 1;
    v.wet = 1;
    v.wind = 1.5;
    v.bloom *= 1.15;
    v.night = Math.max(v.night, 0.3 * (1 - day) + 0.12);
  } else if (weather === 'snow') {
    v.sunIntensity *= 0.5;
    v.ambIntensity *= 1.05;
    mixColor(v.zenith, 0x1a2028, 0x8c98a8, day);
    mixColor(v.horizon, 0x2a323c, 0xc8d0d8, day);
    mixColor(v.fog, 0x262e38, 0xcfd6dc, day);
    mixColor(v.ground, 0x1a1e24, 0xa8b0b8, day);
    v.fogDensity *= 1.7;
    v.cloud = 0.92;
    mixColor(v.cloudColor, 0x2a3038, 0xc4ccd4, day);
    v.stars = 0;
    v.sunDisc = 0;
    v.moon = 0;
    v.snow = 1;
    v.wet = 0.15;
    v.wind = 0.8;
    v.night = Math.max(v.night, 0.25 * (1 - day) + 0.1);
  }

  mixColor(v.waterDeep, 0x04090e, 0x336068, day);
  mixColor(v.waterShallow, 0x081214, 0x5f9682, day);
  if (weather !== 'clear') {
    v.waterDeep.lerp(tmpA.setHex(0x2a3238).multiplyScalar(0.25 + 0.75 * day), 0.45);
    v.waterShallow.lerp(tmpA.setHex(0x4a5458).multiplyScalar(0.25 + 0.75 * day), 0.45);
  }
}

export interface EnvTargets {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fog: THREE.FogExp2;
  sky: Sky;
  waterUniforms: Record<string, THREE.IUniform>;
}

export class Environment {
  hour = 10;
  weather: Weather = 'clear';
  readonly cur: EnvValues = blank();
  private readonly target: EnvValues = blank();
  private readonly from: EnvValues = blank();
  private blend = 1;
  private readonly blendTime = 2;
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly t: EnvTargets) {
    compute(this.hour, this.weather, this.cur);
    this.apply();
  }

  set(hour: number, weather: Weather, instant = false): void {
    this.hour = hour;
    this.weather = weather;
    if (instant) {
      compute(hour, weather, this.cur);
      this.blend = 1;
      this.apply();
      return;
    }
    copyValues(this.from, this.cur);
    compute(hour, weather, this.target);
    this.blend = 0;
  }

  update(dt: number): void {
    if (this.blend >= 1) return;
    this.blend = Math.min(1, this.blend + dt / this.blendTime);
    const e = this.blend * this.blend * (3 - 2 * this.blend);
    mixValues(this.cur, this.from, this.target, e);
    this.apply();
  }

  private apply(): void {
    const v = this.cur;
    const t = this.t;
    t.sun.color.copy(v.sunColor);
    t.sun.intensity = v.sunIntensity;
    t.hemi.color.copy(v.ambSky);
    t.hemi.groundColor.copy(v.ambGround);
    t.hemi.intensity = v.ambIntensity;
    t.fog.color.copy(v.fog);
    t.fog.density = v.fogDensity;
    t.sky.uniforms.uZenith.value.copy(v.zenith);
    t.sky.uniforms.uHorizon.value.copy(v.horizon);
    // 地平线以下与雾同色：远处地形边缘与天空无缝衔接
    t.sky.uniforms.uGround.value.copy(v.fog);
    t.sky.uniforms.uSunColor.value.copy(v.sunColor).multiplyScalar(Math.max(0.15, v.sunIntensity * 0.35));
    t.sky.uniforms.uCloudColor.value.copy(v.cloudColor);
    t.sky.uniforms.uCloud.value = v.cloud;
    t.sky.uniforms.uStars.value = v.stars;
    t.sky.uniforms.uSunDisc.value = v.sunDisc;
    t.sky.uniforms.uMoon.value = v.moon;
    U.uSunDir.value.copy(v.lightDir);
    U.uSunColor.value.copy(v.sunColor).multiplyScalar(v.sunIntensity);
    U.uSkyColor.value.copy(v.horizon);
    U.uSnow.value = v.snow;
    U.uWet.value = v.wet;
    U.uRain.value = v.rain;
    U.uWind.value = v.wind;
    U.uNight.value = v.night;
    U.uDay.value = smoothstep(-8 * DEG, 6 * DEG, sunDirection(this.hour, this.tmp));
    if (t.waterUniforms.uDeep) (t.waterUniforms.uDeep.value as THREE.Color).copy(v.waterDeep);
    if (t.waterUniforms.uShallow) (t.waterUniforms.uShallow.value as THREE.Color).copy(v.waterShallow);
  }
}

function copyValues(a: EnvValues, b: EnvValues): void {
  a.lightDir.copy(b.lightDir);
  a.sunDir.copy(b.sunDir);
  a.sunColor.copy(b.sunColor);
  a.sunIntensity = b.sunIntensity;
  a.ambSky.copy(b.ambSky);
  a.ambGround.copy(b.ambGround);
  a.ambIntensity = b.ambIntensity;
  a.zenith.copy(b.zenith);
  a.horizon.copy(b.horizon);
  a.ground.copy(b.ground);
  a.fog.copy(b.fog);
  a.fogDensity = b.fogDensity;
  a.cloud = b.cloud;
  a.cloudColor.copy(b.cloudColor);
  a.stars = b.stars;
  a.exposure = b.exposure;
  a.bloom = b.bloom;
  a.rain = b.rain;
  a.snow = b.snow;
  a.wet = b.wet;
  a.wind = b.wind;
  a.night = b.night;
  a.sunDisc = b.sunDisc;
  a.moon = b.moon;
  a.waterDeep.copy(b.waterDeep);
  a.waterShallow.copy(b.waterShallow);
}

function mixValues(o: EnvValues, a: EnvValues, b: EnvValues, t: number): void {
  o.lightDir.copy(a.lightDir).lerp(b.lightDir, t).normalize();
  o.sunDir.copy(a.sunDir).lerp(b.sunDir, t).normalize();
  o.sunColor.copy(a.sunColor).lerp(b.sunColor, t);
  o.sunIntensity = lerp(a.sunIntensity, b.sunIntensity, t);
  o.ambSky.copy(a.ambSky).lerp(b.ambSky, t);
  o.ambGround.copy(a.ambGround).lerp(b.ambGround, t);
  o.ambIntensity = lerp(a.ambIntensity, b.ambIntensity, t);
  o.zenith.copy(a.zenith).lerp(b.zenith, t);
  o.horizon.copy(a.horizon).lerp(b.horizon, t);
  o.ground.copy(a.ground).lerp(b.ground, t);
  o.fog.copy(a.fog).lerp(b.fog, t);
  o.fogDensity = lerp(a.fogDensity, b.fogDensity, t);
  o.cloud = lerp(a.cloud, b.cloud, t);
  o.cloudColor.copy(a.cloudColor).lerp(b.cloudColor, t);
  o.stars = lerp(a.stars, b.stars, t);
  o.exposure = lerp(a.exposure, b.exposure, t);
  o.bloom = lerp(a.bloom, b.bloom, t);
  o.rain = lerp(a.rain, b.rain, t);
  o.snow = lerp(a.snow, b.snow, t);
  o.wet = lerp(a.wet, b.wet, t);
  o.wind = lerp(a.wind, b.wind, t);
  o.night = lerp(a.night, b.night, t);
  o.sunDisc = lerp(a.sunDisc, b.sunDisc, t);
  o.moon = lerp(a.moon, b.moon, t);
  o.waterDeep.copy(a.waterDeep).lerp(b.waterDeep, t);
  o.waterShallow.copy(a.waterShallow).lerp(b.waterShallow, t);
}
