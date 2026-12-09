import { describe, expect, it } from 'vitest';
import { CELL, COARSE_CELL, CS, HALF, M_PER_DEG_LON, QUALITY, W, clamp, lerp, smoothstep } from '../src/config';

describe('数学工具', () => {
  it('clamp 限制到区间', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
  });

  it('lerp 线性插值', () => {
    expect(lerp(2, 6, 0)).toBe(2);
    expect(lerp(2, 6, 1)).toBe(6);
    expect(lerp(2, 6, 0.25)).toBe(3);
  });

  it('smoothstep 两端为 0/1 且单调', () => {
    expect(smoothstep(0, 1, -1)).toBe(0);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5, 10);
    let prev = -1;
    for (let i = 0; i <= 20; i++) {
      const v = smoothstep(0, 1, i / 20);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});

describe('世界常量', () => {
  it('由 world.json 推导的网格尺寸自洽', () => {
    expect(HALF).toBe(W.size / 2);
    expect(CELL).toBeCloseTo(W.size / (W.terrainN - 1), 10);
    expect(COARSE_CELL).toBeCloseTo(CELL * 2, 10);
    expect(CS).toBe((W.terrainN - 1) / 2);
    expect(W.coarseSegments * 2).toBe(W.terrainN - 1);
  });

  it('经度每度米数按纬度缩放', () => {
    expect(M_PER_DEG_LON).toBeCloseTo(W.mPerDegLonBase * Math.cos((W.lat0 * Math.PI) / 180), 6);
    expect(M_PER_DEG_LON).toBeGreaterThan(90000);
    expect(M_PER_DEG_LON).toBeLessThan(W.mPerDegLonBase);
  });
});

describe('画质档位', () => {
  it('三档齐全且逐档递减', () => {
    expect(Object.keys(QUALITY).sort()).toEqual(['high', 'low', 'medium']);
    expect(QUALITY.high.pixelRatio).toBeGreaterThan(QUALITY.medium.pixelRatio);
    expect(QUALITY.medium.pixelRatio).toBeGreaterThan(QUALITY.low.pixelRatio);
    expect(QUALITY.high.treeFar).toBeGreaterThan(QUALITY.medium.treeFar);
    expect(QUALITY.medium.treeFar).toBeGreaterThan(QUALITY.low.treeFar);
  });

  it('低画质关闭反射、阴影与泛光', () => {
    expect(QUALITY.low.reflection).toBe(0);
    expect(QUALITY.low.shadowSize).toBe(0);
    expect(QUALITY.low.bloom).toBe(false);
    expect(QUALITY.high.reflection).toBeGreaterThan(0);
    expect(QUALITY.high.shadowSize).toBeGreaterThan(0);
  });

  it('盆地补丁步长与细分倍数一致', () => {
    expect(QUALITY.high.patchStride).toBe(1);
    expect(QUALITY.medium.patchStride).toBe(2);
    expect(W.patchSubdiv % QUALITY.medium.patchStride).toBe(0);
  });
});
