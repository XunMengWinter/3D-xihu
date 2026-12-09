import { describe, expect, it } from 'vitest';
import { HALF } from '../src/config';
import { WATER_LEVEL, makeSyntheticWorld } from './synthetic';
import { loadTestWorld } from './world';

describe('HeightField（合成世界）', () => {
  const { hf } = makeSyntheticWorld();

  it('盆地内查细网格补丁并双线性插值', () => {
    expect(hf.heightAt(0, 0)).toBeCloseTo(15, 6);
    expect(hf.heightAt(5, 0)).toBeCloseTo(15.05, 6);
    expect(hf.heightAt(-1000, -1000)).toBeCloseTo(5, 6);
  });

  it('盆地外查粗网格，越界坐标被夹紧', () => {
    expect(hf.heightAt(3000, 0)).toBeCloseTo(20, 6);
    expect(hf.heightAt(1e9, -1e9)).toBeCloseTo(20, 6);
  });

  it('groundAt 取地面与水位的较大者', () => {
    expect(hf.groundAt(0, 0)).toBeCloseTo(15, 6);
    expect(hf.groundAt(-1000, 0)).toBeCloseTo(WATER_LEVEL, 6);
  });

  it('inBasin 判定含边界', () => {
    expect(hf.inBasin(0, 0)).toBe(true);
    expect(hf.inBasin(1000, 1000)).toBe(true);
    expect(hf.inBasin(1000.5, 0)).toBe(false);
    expect(hf.inBasin(0, -1001)).toBe(false);
  });

  it('sdfAt：水域为负、陆地为正、盆地外返回 1000', () => {
    expect(hf.sdfAt(0, 0)).toBeCloseTo(-40, 4);
    expect(hf.sdfAt(-900, -900)).toBeCloseTo(40, 4);
    expect(hf.sdfAt(3000, 0)).toBe(1000);
  });
});

describe('HeightField（真实数据）', () => {
  const { data, hf } = loadTestWorld();
  const wl = data.meta.waterLevel;

  it('湖心低于水位，且在水中', () => {
    expect(hf.heightAt(820, -990)).toBeLessThan(wl);
    expect(hf.groundAt(820, -990)).toBeCloseTo(wl, 6);
    expect(hf.sdfAt(820, -990)).toBeLessThan(-10);
  });

  it('山体地标处的地形高于湖面', () => {
    const at = (id: string) => data.landmarks.find((l) => l.id === id)!;
    const bg = at('beigaofeng');
    const ng = at('nangaofeng');
    const bs = at('baoshishan');
    const yh = at('yuhuangshan');
    // SRTM 30 m 网格会把山顶尖峰抹平，因此只断言量级
    expect(hf.heightAt(bg.x, bg.z)).toBeGreaterThan(250);
    expect(hf.heightAt(ng.x, ng.z)).toBeGreaterThan(200);
    expect(hf.heightAt(yh.x, yh.z)).toBeGreaterThan(200);
    expect(hf.heightAt(bs.x, bs.z)).toBeGreaterThan(60);
  });

  it('苏堤与白堤露出水面', () => {
    const sudi = data.landmarks.find((l) => l.id === 'sudi')!;
    const baidi = data.landmarks.find((l) => l.id === 'baidi')!;
    expect(hf.sdfAt(sudi.x, sudi.z)).toBeGreaterThan(0);
    expect(hf.sdfAt(baidi.x, baidi.z)).toBeGreaterThan(0);
    expect(hf.groundAt(baidi.x, baidi.z)).toBeGreaterThanOrEqual(wl);
  });

  it('补丁边界与粗网格连续', () => {
    const p = data.meta.patch;
    for (const [x, z] of [
      [p.x1 - 0.5, 0],
      [p.x0 + 0.5, 0],
      [0, p.z1 - 0.5],
      [0, p.z0 + 0.5],
    ]) {
      const inside = hf.heightAt(x, z);
      const outside = hf.heightAt(x + Math.sign(x) * 1, z + Math.sign(z) * 1);
      expect(Math.abs(inside - outside)).toBeLessThan(4);
    }
  });

  it('世界角点返回有效高度', () => {
    for (const [x, z] of [
      [-HALF, -HALF],
      [HALF, HALF],
      [-HALF, HALF],
      [HALF, -HALF],
    ]) {
      expect(Number.isFinite(hf.heightAt(x, z))).toBe(true);
    }
  });
});
