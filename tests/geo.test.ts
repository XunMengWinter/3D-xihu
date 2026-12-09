import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Geo, xform } from '../src/world/geo';

function allFinite(a: ArrayLike<number>): boolean {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
}

/** 每个三角形的几何法线应与「中心指向三角形」的方向一致（朝外）。 */
function outward(g: Geo, cx: number, cy: number, cz: number): boolean {
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const r = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < g.idx.length; i += 3) {
    p.fromArray(g.pos, g.idx[i] * 3);
    q.fromArray(g.pos, g.idx[i + 1] * 3);
    r.fromArray(g.pos, g.idx[i + 2] * 3);
    n.subVectors(q, p).cross(c.subVectors(r, p));
    if (n.lengthSq() < 1e-10) continue;
    c.copy(p).add(q).add(r).multiplyScalar(1 / 3).sub(new THREE.Vector3(cx, cy, cz));
    if (n.dot(c) <= 0) return false;
  }
  return true;
}

describe('Geo 累加器', () => {
  it('顶点与索引计数一致，自定义属性按声明尺寸填充', () => {
    const g = new Geo({ color: 3, aGlow: 1 });
    const a = g.v(0, 0, 0, 0, 1, 0, { color: [1, 0.5, 0.25], aGlow: 0.75 });
    const b = g.v(1, 0, 0, 0, 1, 0);
    const c = g.v(0, 0, 1, 0, 1, 0);
    const d = g.v(1, 0, 1, 0, 1, 0);
    g.tri(a, b, c);
    g.quad(a, b, d, c);
    expect(g.vertexCount).toBe(4);
    expect(g.idx.length).toBe(9);
    const geo = g.build();
    expect(geo.getAttribute('position').count).toBe(4);
    expect(geo.getAttribute('color').count).toBe(4);
    expect(geo.getAttribute('color').array[0]).toBeCloseTo(1, 6);
    expect(geo.getAttribute('color').array[1]).toBeCloseTo(0.5, 6);
    expect(geo.getAttribute('aGlow').array[0]).toBeCloseTo(0.75, 6);
    // 缺省属性补 0
    expect(geo.getAttribute('color').array[3]).toBe(0);
    expect(geo.getAttribute('aGlow').array[1]).toBe(0);
    expect(geo.getIndex()!.count).toBe(9);
  });

  it('水平四边形从上方看逆时针时法线朝上', () => {
    const g = new Geo();
    g.quadFlat([0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0]);
    expect(g.nor[0]).toBeCloseTo(0, 6);
    expect(g.nor[1]).toBeCloseTo(1, 6);
    expect(g.nor[2]).toBeCloseTo(0, 6);
    expect(g.idx.length).toBe(6);
  });

  it('盒子：默认 5 个面，加底面 6 个面，法线全部朝外', () => {
    const g = new Geo();
    g.box(10, 2, -5, 4, 6, 2, 0);
    expect(g.vertexCount).toBe(20);
    expect(g.idx.length).toBe(30);
    expect(outward(g, 10, 5, -5)).toBe(true);
    const bb = g.build().boundingBox!;
    expect(bb.min.x).toBeCloseTo(8, 6);
    expect(bb.max.x).toBeCloseTo(12, 6);
    expect(bb.min.y).toBeCloseTo(2, 6);
    expect(bb.max.y).toBeCloseTo(8, 6);
    expect(bb.min.z).toBeCloseTo(-6, 6);
    expect(bb.max.z).toBeCloseTo(-4, 6);

    const g2 = new Geo();
    g2.box(0, 0, 0, 2, 2, 2, 0, undefined, true);
    expect(g2.vertexCount).toBe(24);
    expect(outward(g2, 0, 1, 0)).toBe(true);
  });

  it('棱柱侧面与顶盖法线朝外', () => {
    const g = new Geo();
    g.prism(3, 0, 4, 2, 2, 5, 8, 0);
    expect(g.vertexCount).toBe(8 * 4 + 8 * 3);
    expect(outward(g, 3, 2.5, 4)).toBe(true);
    // 收分到尖顶时不生成顶盖
    const cone = new Geo();
    cone.prism(0, 0, 0, 3, 0, 6, 6, 0);
    expect(cone.vertexCount).toBe(6 * 4);
  });

  it('append 按矩阵变换位置与法线，并偏移索引', () => {
    const a = new Geo({ color: 3 });
    a.box(0, 0, 0, 1, 1, 1, 0, { color: [1, 1, 1] });
    const b = new Geo({ color: 3 });
    b.box(0, 0, 0, 1, 1, 1, 0, { color: [0.5, 0.5, 0.5] });
    a.append(b, xform(10, 0, 0, Math.PI / 2, 2));
    expect(a.vertexCount).toBe(40);
    const geo = a.build();
    expect(allFinite(geo.getAttribute('position').array)).toBe(true);
    expect(allFinite(geo.getAttribute('normal').array)).toBe(true);
    const idx = geo.getIndex()!;
    for (let i = 0; i < idx.count; i++) expect(idx.array[i]).toBeLessThan(40);
    const bb = geo.boundingBox!;
    expect(bb.max.x).toBeCloseTo(11, 5);
    expect(bb.max.y).toBeCloseTo(2, 5);
    expect(bb.min.x).toBeCloseTo(-0.5, 5);
    // 颜色属性一并并入
    expect(geo.getAttribute('color').array[20 * 3]).toBeCloseTo(0.5, 6);
    for (let i = 0; i < a.nor.length; i += 3) expect(Math.hypot(a.nor[i], a.nor[i + 1], a.nor[i + 2])).toBeCloseTo(1, 5);
  });

  it('xform 为绕 Y 旋转 + 平移 + 等比缩放', () => {
    const p = new THREE.Vector3(1, 0, 0).applyMatrix4(xform(1, 2, 3, Math.PI / 2, 1));
    expect(p.x).toBeCloseTo(1, 6);
    expect(p.y).toBeCloseTo(2, 6);
    expect(p.z).toBeCloseTo(2, 6);
    const s = new THREE.Vector3(1, 1, 1).applyMatrix4(xform(0, 0, 0, 0, 3));
    expect(s.x).toBeCloseTo(3, 6);
  });
});
