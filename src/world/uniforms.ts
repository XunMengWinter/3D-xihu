import * as THREE from 'three';

/** 全局共享 uniform：所有注入材质与自定义着色器引用同一对象，逐帧只更新一处。 */
export const U = {
  uTime: { value: 0 },
  uSnow: { value: 0 },
  uWet: { value: 0 },
  uRain: { value: 0 },
  uWind: { value: 1 },
  uNight: { value: 0 },
  uDay: { value: 1 },
  uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.5).normalize() },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uSkyColor: { value: new THREE.Color(0.6, 0.75, 0.9) },
  uZenith: { value: new THREE.Color(0x2468cc) },
  uHorizon: { value: new THREE.Color(0xb0d4f2) },
  /** 地平线以下的天空颜色，与雾同色，使地形边缘自然融入天空 */
  uGround: { value: new THREE.Color(0xc0dcee) },
  uSkySun: { value: new THREE.Color(1, 1, 1) },
  uCloudAmt: { value: 0.3 },
  uLandcover: { value: null as THREE.Texture | null },
  uSdf: { value: null as THREE.Texture | null },
  uPatchRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  uSdfRange: { value: 40 },
  uWaterLevel: { value: 0 },
};

export type GlobalUniforms = typeof U;
