import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Geo } from '../src/world/geo';
import { createLandmarks } from '../src/world/landmarks';
import { C, brickPagoda, hall, lotus, pagoda, paifang, pavilion, stelePavilion, stonePagoda, zigzag } from '../src/world/landmarks/kit';
import { loadTestWorld } from './world';

function geoOk(g: Geo): boolean {
  if (g.vertexCount === 0) return false;
  for (const v of g.pos) if (!Number.isFinite(v)) return false;
  for (let i = 0; i < g.nor.length; i += 3) {
    const l = Math.hypot(g.nor[i], g.nor[i + 1], g.nor[i + 2]);
    if (!(l > 0.98 && l < 1.02)) return false;
  }
  for (const i of g.idx) if (i < 0 || i >= g.vertexCount) return false;
  return true;
}

describe('地标构件库', () => {
  const g = (): Geo => new Geo({ color: 3, aGlow: 1 });

  it('pagoda 返回塔顶高度且几何有效', () => {
    const a = g();
    const top = pagoda(a, { levels: 5, r0: 11.5, levelH: 9.6, taper: 0.87, eave: 3.6, eaveRise: 1.5, upturn: 1.2, wall: C.redDark, roof: C.bronze, trim: C.wood, baseH: 3.2, baseR: 18, balcony: true, spireH: 8 });
    expect(top).toBeGreaterThan(55);
    expect(top).toBeLessThan(90);
    expect(geoOk(a)).toBe(true);
  });

  it('brickPagoda / pavilion / hall / paifang / stonePagoda / stelePavilion / lotus / zigzag 均生成有效几何', () => {
    const cases: [string, (x: Geo) => void][] = [
      ['brickPagoda', (x) => void brickPagoda(x, { levels: 7, r0: 3.3, levelH: 5.4, taper: 0.93, brick: C.brick, trim: C.brickDark, baseH: 1.6, spireH: 6 })],
      ['pavilion', (x) => pavilion(x, { sides: 4, r: 7, colH: 4.6, rise: 4.2, double: true, rail: true, glow: 0.55 })],
      ['hall', (x) => hall(x, { w: 26, d: 12, wallH: 7, rise: 3.6, wall: C.white, roof: C.tileGreen, glow: 0.5, levels: 2 })],
      ['paifang', (x) => paifang(x, 15, 8.5, C.stoneLight, C.tile)],
      ['stonePagoda', (x) => stonePagoda(x, 1.5)],
      ['stelePavilion', (x) => stelePavilion(x, 2.8)],
      ['lotus', (x) => lotus(x, 0, 0, 6, 0, 12, 3)],
      ['zigzag', (x) => zigzag(x, [[0, 0], [4, 2], [8, 0]], 2.6, 0, C.stoneLight, C.stone)],
    ];
    for (const [name, fn] of cases) {
      const x = g();
      fn(x);
      expect(geoOk(x), name).toBe(true);
    }
  });

  it('构件在局部坐标下以原点为中心、底部贴地', () => {
    const x = g();
    pagoda(x, { levels: 3, r0: 5, levelH: 6, taper: 0.9, eave: 2, eaveRise: 1, upturn: 0.6, wall: C.redDark, roof: C.bronze, trim: C.wood, baseH: 2, spireH: 4 });
    const bb = x.build().boundingBox!;
    expect(Math.abs(bb.min.x + bb.max.x)).toBeLessThan(0.5);
    expect(Math.abs(bb.min.z + bb.max.z)).toBeLessThan(0.5);
    expect(bb.min.y).toBeLessThan(0);
    expect(bb.max.y).toBeGreaterThan(20);
  });
});

describe('地标组合（真实数据）', () => {
  const { data, hf } = loadTestWorld();
  const lm = createLandmarks(data, hf);
  const meshes = lm.group.children as THREE.Mesh[];

  it('生成多个地标网格', () => {
    expect(lm.count).toBe(meshes.length);
    expect(lm.count).toBeGreaterThan(40);
    for (const m of meshes) expect(m.name.startsWith('lm-')).toBe(true);
  });

  it('网格含 position / normal / color / aGlow 且数值有效', () => {
    let ok = true;
    for (const m of meshes) {
      const g = m.geometry;
      const pos = g.getAttribute('position');
      if (!pos || !g.getAttribute('normal') || !g.getAttribute('color') || !g.getAttribute('aGlow')) ok = false;
      else {
        for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) ok = false;
        const idx = g.getIndex();
        if (idx) for (let i = 0; i < idx.array.length; i++) if (idx.array[i] >= pos.count) ok = false;
      }
    }
    expect(ok).toBe(true);
  });

  it('塔阁与湖心亭摆在地标坐标上', () => {
    for (const id of ['leifengta', 'baochuta', 'chenghuangge', 'huxinting']) {
      const l = data.landmarks.find((x) => x.id === id)!;
      const at = meshes.filter((m) => m.name === 'lm-' + id);
      expect(at.length, id).toBeGreaterThan(0);
      expect(at.some((m) => Math.hypot(m.position.x - l.x, m.position.z - l.z) < 1), id).toBe(true);
    }
  });

  it('建筑不沉入地面以下过深', () => {
    for (const m of meshes) {
      // 院墙与荷花合并为世界坐标几何，网格原点固定在 y = 0
      if (m.name.endsWith('-wall') || m.name === 'lm-lotus') continue;
      const y = m.position.y;
      expect(Number.isFinite(y)).toBe(true);
      expect(y).toBeGreaterThan(data.meta.waterLevel - 3);
      expect(y).toBeLessThan(400);
    }
  });
});
