import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Environment, sunDirection } from '../src/world/environment';
import { createSky } from '../src/world/sky';
import { U } from '../src/world/uniforms';

const DEG = Math.PI / 180;

function makeEnv() {
  const sky = createSky();
  const waterUniforms = { uDeep: { value: new THREE.Color() }, uShallow: { value: new THREE.Color() } };
  const targets = {
    sun: new THREE.DirectionalLight(),
    hemi: new THREE.HemisphereLight(),
    fog: new THREE.FogExp2(0xffffff, 0.0001),
    sky,
    waterUniforms,
  };
  return { env: new Environment(targets), targets, waterUniforms, sky };
}

describe('sunDirection（4 月上旬杭州）', () => {
  const v = new THREE.Vector3();

  it('正午高度角高、午夜为负', () => {
    expect(sunDirection(12, v)).toBeGreaterThan(55 * DEG);
    expect(sunDirection(12, v)).toBeLessThan(75 * DEG);
    expect(sunDirection(0, v)).toBeLessThan(-20 * DEG);
  });

  it('方向为单位向量', () => {
    for (const h of [0, 6, 9, 12, 15, 18, 21]) {
      sunDirection(h, v);
      expect(v.length()).toBeCloseTo(1, 6);
    }
  });

  it('上午在东（+X）、下午在西（-X）、正午偏南（+Z）', () => {
    sunDirection(8, v);
    expect(v.x).toBeGreaterThan(0.3);
    sunDirection(17, v);
    expect(v.x).toBeLessThan(-0.3);
    sunDirection(12, v);
    expect(v.z).toBeGreaterThan(0);
    expect(Math.abs(v.x)).toBeLessThan(0.05);
  });
});

describe('天空与全局 uniform', () => {
  it('天空材质与地形边缘淡出共享同一组 uniform 对象', () => {
    const sky = createSky();
    expect(sky.uniforms.uZenith).toBe(U.uZenith);
    expect(sky.uniforms.uHorizon).toBe(U.uHorizon);
    expect(sky.uniforms.uGround).toBe(U.uGround);
    expect(sky.uniforms.uSunColor).toBe(U.uSkySun);
    expect(sky.uniforms.uCloud).toBe(U.uCloudAmt);
  });
});

describe('Environment', () => {
  it('正午晴天：白天、强日照、湖面为日间水色', () => {
    const { env, targets, waterUniforms } = makeEnv();
    env.set(12, 'clear', true);
    expect(env.cur.night).toBeLessThan(0.05);
    expect(env.cur.sunIntensity).toBeGreaterThan(2.5);
    expect(env.cur.rain).toBe(0);
    expect(env.cur.snow).toBe(0);
    expect(env.cur.wet).toBe(0);
    expect(U.uDay.value).toBeGreaterThan(0.95);
    expect(U.uRain.value).toBe(0);
    expect(U.uSnow.value).toBe(0);
    expect(targets.sun.intensity).toBeCloseTo(env.cur.sunIntensity, 6);
    expect(targets.fog.color.getHex()).toBe(env.cur.fog.getHex());
    expect(targets.fog.density).toBeCloseTo(env.cur.fogDensity, 9);
    // 地平线以下与雾同色，远处地形边缘才能融入天空
    expect(targets.sky.uniforms.uGround.value.getHex()).toBe(env.cur.fog.getHex());
    expect(waterUniforms.uDeep.value.getHex()).toBe(env.cur.waterDeep.getHex());
    expect(waterUniforms.uShallow.value.getHex()).toBe(env.cur.waterShallow.getHex());
    expect(env.cur.waterShallow.r).toBeGreaterThan(env.cur.waterDeep.r);
  });

  it('深夜：夜间系数为 1、月光照明、湖面变暗、曝光提高', () => {
    const { env } = makeEnv();
    env.set(12, 'clear', true);
    const dayDeep = env.cur.waterDeep.clone();
    const dayExposure = env.cur.exposure;
    env.set(23, 'clear', true);
    expect(env.cur.night).toBeGreaterThan(0.95);
    expect(env.cur.stars).toBeGreaterThan(0);
    expect(env.cur.sunIntensity).toBeCloseTo(0.3, 6);
    expect(env.cur.exposure).toBeGreaterThan(dayExposure);
    expect(U.uDay.value).toBeLessThan(0.05);
    expect(env.cur.waterDeep.r).toBeLessThan(dayDeep.r);
    expect(env.cur.waterDeep.g).toBeLessThan(dayDeep.g);
    // 光源方向改用月光方向
    expect(env.cur.lightDir.x).toBeGreaterThan(0);
  });

  it('烟雨：下雨、湿润、日照减弱、雾更浓', () => {
    const clear = makeEnv().env;
    clear.set(12, 'clear', true);
    const { env } = makeEnv();
    env.set(12, 'rain', true);
    expect(env.cur.rain).toBe(1);
    expect(env.cur.wet).toBe(1);
    expect(env.cur.snow).toBe(0);
    expect(env.cur.cloud).toBe(1);
    expect(env.cur.sunDisc).toBe(0);
    expect(env.cur.stars).toBe(0);
    expect(env.cur.sunIntensity).toBeLessThan(clear.cur.sunIntensity * 0.4);
    expect(env.cur.fogDensity).toBeGreaterThan(clear.cur.fogDensity * 2);
    expect(U.uRain.value).toBe(1);
    expect(U.uWet.value).toBe(1);
    expect(U.uWind.value).toBeGreaterThan(1);
  });

  it('雪：积雪、弱日照、无日轮', () => {
    const { env } = makeEnv();
    env.set(12, 'snow', true);
    expect(env.cur.snow).toBe(1);
    expect(env.cur.rain).toBe(0);
    expect(env.cur.sunDisc).toBe(0);
    expect(env.cur.wet).toBeGreaterThan(0);
    expect(env.cur.wet).toBeLessThan(0.5);
    expect(U.uSnow.value).toBe(1);
  });

  it('天气切换在 2 秒内平滑过渡到目标值', () => {
    const { env } = makeEnv();
    env.set(12, 'clear', true);
    env.set(22, 'clear');
    env.update(1);
    expect(env.cur.night).toBeGreaterThan(0.2);
    expect(env.cur.night).toBeLessThan(0.9);
    env.update(1.5);
    expect(env.cur.night).toBeGreaterThan(0.95);
  });

  it('instant 设置立即生效，小时数按 24 取模', () => {
    const a = makeEnv().env;
    a.set(25, 'clear', true);
    const b = makeEnv().env;
    b.set(1, 'clear', true);
    expect(a.cur.sunIntensity).toBeCloseTo(b.cur.sunIntensity, 9);
    expect(a.cur.night).toBeCloseTo(b.cur.night, 9);
    expect(a.cur.fog.getHex()).toBe(b.cur.fog.getHex());
  });
});
