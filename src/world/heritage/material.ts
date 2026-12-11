// 历史建筑材质：顶点色 + 按材质类别（墙 / 瓦屋面 / 线脚 / 玻璃 / 石作）着色。
// 窗格由着色器按开间与层高程序化绘制（竖长窗 / 拱券窗 / 花格窗 / 柱廊暗开间 / 横向长窗 / 方窗），
// 瓦垄按屋面坐标绘制；夜间按窗随机亮灯。形制依据实景照片与公开资料，参数见 specs.ts / styles.ts。
import * as THREE from 'three';
import { inject, GLSL_NOISE } from '../materials';
import { U } from '../uniforms';

const FRAG_PARS = /* glsl */ `
uniform float uSnow;
uniform float uWet;
uniform float uNight;
varying vec2 vUV;
varying vec4 vWin;
varying float vKind;
varying float vGlow;
${GLSL_NOISE}
`;

const FRAG_MAIN = /* glsl */ `
{
  vec3 wn = normalize(vWNormal);
  float dist = length(cameraPosition - vWPos);
  // 细节淡出：远处 + 窗格接近像素尺度时（按屏幕导数）淡成均值，避免摩尔纹
  float px = max(fwidth(vUV.x), fwidth(vUV.y));
  float detail = (1.0 - smoothstep(110.0, 420.0, dist)) * (1.0 - smoothstep(0.06, 0.3, px));
  // 顶点色已在 color_fragment 中乘入 diffuseColor
  vec3 col = diffuseColor.rgb;
  vec3 wallCol = col;
  float rough = 0.88;
  vec3 emis = vec3(0.0);
  float sn = 0.0;
  if (vKind < 0.5) {
    // ── 墙：按开间 / 层高画窗 ──
    float bay = max(vWin.x, 0.6);
    float fh = max(vWin.y, 1.2);
    float style = vWin.z;
    float seed = vWin.w;
    vec2 cell = vec2(vUV.x / bay, vUV.y / fh);
    vec2 id = floor(cell);
    vec2 f = fract(cell);
    vec2 m = vec2(f.x * bay, f.y * fh);
    float h1 = hash12(id + seed * 97.0);
    col *= 0.9 + 0.2 * vnoise(vWPos.xz * 0.5 + vWPos.y * 0.8);
    col *= mix(0.78, 1.0, smoothstep(0.0, 1.4, vUV.y));
    wallCol = col;
    if (style > 0.5) {
      float cx = bay * 0.5;
      float dx = abs(m.x - cx);
      float w = 1.0;
      float sill = 0.95;
      float h = 1.6;
      if (style < 1.5) { w = min(1.15, bay * 0.42); h = clamp(fh - 1.5, 1.0, 2.2); }
      else if (style < 2.5) { w = min(1.25, bay * 0.45); h = clamp(fh - 1.4, 1.2, 2.5); }
      else if (style < 3.5 || style > 6.5) { w = bay * 0.8; sill = 0.7; h = clamp(fh - 1.2, 1.0, 2.4); }
      else if (style < 4.5) { w = bay - 0.5; sill = 0.0; h = fh - 0.3; }
      else if (style < 5.5) { w = bay * 0.86; sill = 1.0; h = clamp(fh - 1.8, 0.9, 1.6); }
      else { w = min(1.3, bay * 0.55); h = w; sill = (fh - h) * 0.5; }
      float sd = max(dx - w * 0.5, max(sill - m.y, m.y - (sill + h)));
      if (style > 1.5 && style < 2.5) {
        // 拱券窗：上部为半圆
        float r = w * 0.5;
        float sy = sill + h - r;
        if (m.y > sy) sd = length(vec2(dx, m.y - sy)) - r;
      }
      float glass = step(sd, 0.0);
      float frame = step(sd, 0.09) * (1.0 - glass);
      float lit = step(0.42, hash12(id * 1.7 + seed * 31.0));
      vec3 lamp = mix(vec3(1.0, 0.8, 0.52), vec3(0.82, 0.9, 1.0), step(0.8, hash12(id + 9.1)));
      if (style < 2.5 || (style > 4.5 && style < 6.5)) {
        vec3 frameCol = mix(wallCol, vec3(0.9, 0.89, 0.86), 0.62);
        float mv = step(abs(m.x - cx), 0.035);
        float mh = step(abs(m.y - (sill + h * 0.52)), 0.035);
        if (style > 4.5 && style < 5.5) { mv = step(abs(fract(m.x / 0.95) - 0.5), 0.04); mh = 0.0; }
        if (style > 5.5) { mv = 0.0; mh = 0.0; }
        float mull = max(mv, mh) * detail;
        vec3 g = mix(vec3(0.08, 0.1, 0.13) * (0.8 + 0.5 * h1), frameCol, mull);
        col = mix(col, frameCol, frame);
        col = mix(col, g, glass);
        rough = mix(rough, mix(0.12, 0.6, mull), glass);
        emis = lamp * lit * glass * (1.0 - mull);
      } else if (style < 3.5 || style > 6.5) {
        // 中式花格窗：木框 + 棂条（style 7 为墨绿漆）
        vec3 wood = style > 6.5 ? vec3(0.13, 0.22, 0.18) : vec3(0.3, 0.17, 0.11);
        vec2 lat = abs(fract(vec2(m.x, m.y) / 0.3) - 0.5);
        float bar = step(0.38, max(lat.x, lat.y));
        vec3 g = mix(vec3(0.09, 0.08, 0.07), wood, bar);
        col = mix(col, wood, frame);
        col = mix(col, g, glass);
        rough = mix(rough, 0.55, glass);
        emis = vec3(1.0, 0.76, 0.46) * (0.3 + 0.7 * lit) * glass * mix(0.45, 1.0, bar) * 0.75;
      } else {
        // 柱廊后的暗开间
        vec3 g = vec3(0.1, 0.09, 0.08) * (0.8 + 0.4 * h1);
        col = mix(col, g, glass);
        rough = mix(rough, 0.5, glass);
        emis = vec3(1.0, 0.8, 0.55) * (0.35 + 0.65 * lit) * glass * 0.5;
      }
      // 远处把窗格淡成略暗的均值，避免闪烁
      float keep = mix(0.4, 1.0, detail);
      col = mix(mix(wallCol, vec3(0.1, 0.11, 0.13), 0.2), col, keep);
      emis *= mix(0.3, 1.0, detail);
    }
  } else if (vKind < 1.5) {
    // ── 瓦屋面：瓦垄（沿坡向）+ 瓦片搭接 ──
    float rows = 0.5 + 0.5 * cos(vUV.x * 24.0);
    float course = 0.5 + 0.5 * cos(vUV.y * 28.0);
    float rowFade = 1.0 - smoothstep(0.15, 0.6, fwidth(vUV.x) * 3.82);
    float courseFade = 1.0 - smoothstep(0.15, 0.6, fwidth(vUV.y) * 4.46);
    col *= 0.82 + 0.3 * vnoise(vWPos.xz * 1.4);
    col *= mix(1.0, mix(0.7, 1.12, rows), rowFade) * mix(1.0, mix(0.92, 1.0, course), courseFade);
    sn = uSnow * smoothstep(0.12, 0.6, wn.y) * (0.72 + 0.28 * rows);
    rough = 0.8;
  } else if (vKind < 2.5) {
    col *= 0.93 + 0.14 * vnoise(vWPos.xz * 1.1 + vWPos.y);
    sn = uSnow * smoothstep(0.5, 0.85, wn.y);
  } else if (vKind < 3.5) {
    rough = 0.16;
  } else {
    col *= 0.84 + 0.32 * vnoise(vWPos.xz * 2.1 + vWPos.y * 1.7);
    sn = uSnow * smoothstep(0.5, 0.85, wn.y);
  }
  col = mix(col, vec3(0.86, 0.89, 0.93), sn);
  rough = mix(rough, 0.92, sn);
  col *= 1.0 - uWet * 0.08;
  rough = mix(rough, 0.32, uWet * 0.45);
  diffuseColor.rgb = col;
  roughnessFactor = rough;
  totalEmissiveRadiance += (emis + col * vGlow) * uNight * 1.15;
}
`;

export function createHeritageMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0, vertexColors: true });
  inject(
    m,
    {
      uniforms: { uSnow: U.uSnow, uWet: U.uWet, uNight: U.uNight },
      vertexPars: 'attribute vec2 aUV;\nattribute vec4 aWin;\nattribute float aKind;\nattribute float aGlow;\nvarying vec2 vUV;\nvarying vec4 vWin;\nvarying float vKind;\nvarying float vGlow;',
      vertexMain: 'vUV = aUV;\nvWin = aWin;\nvKind = aKind;\nvGlow = aGlow;',
      fragmentPars: FRAG_PARS,
      fragmentRoughness: FRAG_MAIN,
    },
    'heritage',
  );
  return m;
}
