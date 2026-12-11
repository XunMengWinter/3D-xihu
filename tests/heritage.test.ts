import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBuildings } from '../src/world/buildings';
import { createRoads } from '../src/world/roads';
import { createHeritage } from '../src/world/heritage';
import { createCorridor } from '../src/world/heritage/zone';
import { NAMED } from '../src/world/heritage/specs';
import { loadTestWorld } from './world';

function geometryOk(g: THREE.BufferGeometry): boolean {
  const pos = g.getAttribute('position');
  if (!pos || pos.count === 0) return false;
  for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) return false;
  const nor = g.getAttribute('normal');
  if (nor) {
    for (let i = 0; i < nor.array.length; i += 3) {
      const l = Math.hypot(nor.array[i], nor.array[i + 1], nor.array[i + 2]);
      if (!(l > 0.98 && l < 1.02)) return false;
    }
  }
  const idx = g.getIndex();
  if (idx) for (let i = 0; i < idx.array.length; i++) if (idx.array[i] >= pos.count) return false;
  return true;
}

const { data, hf } = loadTestWorld();

describe('走廊判定', () => {
  const corridor = createCorridor(data);

  it('孤山、白堤、北山街两侧分区正确', () => {
    expect(corridor.zoneAt(517.8, -1749.9)).toBe('gushan'); // 文澜阁
    expect(corridor.zoneAt(116.7, -1844.5)).toBe('gushan'); // 慕才亭
    expect(corridor.zoneAt(627.5, -2289)).toBe('beishan-n'); // 新新饭店
    expect(corridor.zoneAt(820, -990)).toBeNull(); // 湖心
    expect(corridor.zoneAt(3000, 3000)).toBeNull();
  });
});

describe('历史建筑', () => {
  const heritage = createHeritage(data, hf);

  it('接管走廊内建筑并生成有效几何', () => {
    expect(heritage.unnamed).toBeGreaterThan(150);
    expect(heritage.named).toBe(NAMED.length);
    // take: false 的带名建筑（OSM 中没有轮廓）不接管任何轮廓
    const free = NAMED.filter((s) => s.take === false).length;
    expect(heritage.taken.size).toBe(heritage.named - free + heritage.unnamed);
    let ok = true;
    let meshes = 0;
    heritage.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        meshes++;
        if (!geometryOk(m.geometry)) ok = false;
      }
    });
    expect(meshes).toBeGreaterThan(0);
    expect(ok).toBe(true);
  });

  it('带名建筑都匹配到轮廓', () => {
    expect(heritage.unmatched).toEqual([]);
  });

  it('被接管的轮廓不再由通用建筑渲染', () => {
    const roads = createRoads(data, hf);
    const all = createBuildings(data, hf, roads.elevatedPts);
    const rest = createBuildings(data, hf, roads.elevatedPts, heritage.taken);
    expect(rest.count).toBeLessThan(all.count);
    expect(rest.count).toBeGreaterThan(9000);
  });
});
