import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { QUALITY } from '../src/config';
import { createBuildings } from '../src/world/buildings';
import { createRoads } from '../src/world/roads';
import { createVegetation } from '../src/world/vegetation';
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

describe('道路与桥梁', () => {
  const roads = createRoads(data, hf);

  it('生成地面道路、桥面、石构件与路灯', () => {
    let meshes = 0;
    let ok = true;
    roads.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh || (o as THREE.Points).isPoints) {
        meshes++;
        if (!geometryOk(m.geometry)) ok = false;
      }
    });
    expect(meshes).toBeGreaterThan(2);
    expect(ok).toBe(true);
  });

  it('高架中心线为成对坐标且在世界范围内', () => {
    const pts = roads.elevatedPts;
    expect(pts.length).toBeGreaterThan(0);
    expect(pts.length % 2).toBe(0);
    let ok = true;
    for (let i = 0; i < pts.length; i++) if (!(Math.abs(pts[i]) <= 5250)) ok = false;
    expect(ok).toBe(true);
  });

  it('update 不抛错', () => {
    expect(() => roads.update(0.00008, 900, 52)).not.toThrow();
  });
});

describe('建筑', () => {
  const roads = createRoads(data, hf);
  const blds = createBuildings(data, hf, roads.elevatedPts);

  it('数量合理（剔除高架附近建筑后不超过原始条数）', () => {
    expect(blds.count).toBeGreaterThan(10000);
    expect(blds.count).toBeLessThanOrEqual(data.buildings.length);
    expect(blds.group.children.length).toBeGreaterThan(0);
  });

  it('所有瓦片几何有效', () => {
    let ok = true;
    blds.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !geometryOk(m.geometry)) ok = false;
    });
    expect(ok).toBe(true);
  });
});

describe('植被', () => {
  it('按焦点流式加载瓦片，实例矩阵有效', () => {
    const veg = createVegetation(data, hf, true);
    const focus = new THREE.Vector3(820, 10, -990);
    for (let i = 0; i < 6; i++) veg.update(focus, QUALITY.high, 2500);
    const s = veg.stats();
    expect(s.instances).toBeGreaterThan(1000);
    expect(s.near + s.far).toBeGreaterThan(0);
    let bad = 0;
    let meshes = 0;
    veg.group.traverse((o) => {
      const im = o as THREE.InstancedMesh;
      if (!im.isInstancedMesh) return;
      meshes++;
      if (im.count < 0) bad++;
      for (let i = 0; i < im.count * 16; i++) if (!Number.isFinite(im.instanceMatrix.array[i])) bad++;
    });
    expect(meshes).toBeGreaterThan(0);
    expect(bad).toBe(0);
  });

  it('焦点移到世界边缘仍可加载', () => {
    const veg = createVegetation(data, hf, false);
    for (let i = 0; i < 4; i++) veg.update(new THREE.Vector3(5200, 10, 5200), QUALITY.low, 400);
    expect(veg.stats().instances).toBeGreaterThanOrEqual(0);
  });
});
