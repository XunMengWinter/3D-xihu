import { describe, expect, it } from 'vitest';
import { HALF } from '../src/config';
import { parseBuildings, parseRoads, parseTrees, parseWater } from '../src/data/loader';
import type { Bridge, Landmark, Meta } from '../src/data/loader';
import { readDataFile, toArrayBuffer } from './world';

const meta = JSON.parse(readDataFile('meta.json').toString('utf8')) as Meta;

describe('二进制解析（真实烘焙数据）', () => {
  it('roads.bin：条数、等级、点数与坐标范围', () => {
    const roads = parseRoads(toArrayBuffer(readDataFile('roads.bin')), meta);
    expect(roads.length).toBe(meta.counts.roads);
    let nodes = 0;
    let inWorld = true;
    let clsOk = true;
    for (const r of roads) {
      if (r.cls < 0 || r.cls >= meta.roadClasses.length) clsOk = false;
      if (r.pts.length < 4 || r.pts.length % 2 !== 0) inWorld = false;
      nodes += r.pts.length / 2;
      for (let i = 0; i < r.pts.length; i++) if (Math.abs(r.pts[i]) > HALF + 1e-3) inWorld = false;
    }
    expect(clsOk).toBe(true);
    expect(inWorld).toBe(true);
    expect(nodes).toBeGreaterThan(50000);
    const names = new Set(roads.map((r) => r.name));
    for (const n of ['白堤', '苏堤', '南山路']) expect(names.has(n)).toBe(true);
    expect(roads.some((r) => r.bridge)).toBe(true);
    expect(roads.some((r) => r.elevated)).toBe(true);
  });

  it('buildings.bin：条数、轮廓与高度', () => {
    const blds = parseBuildings(toArrayBuffer(readDataFile('buildings.bin')));
    expect(blds.length).toBe(meta.counts.buildings);
    let ok = true;
    for (const b of blds) {
      if (b.pts.length < 6 || b.pts.length % 2 !== 0 || b.h === 0) ok = false;
    }
    expect(ok).toBe(true);
  });

  it('water.bin：三类水体与大型水面', () => {
    const water = parseWater(toArrayBuffer(readDataFile('water.bin')));
    expect(water.length).toBe(meta.counts.waterDecals);
    expect(water.every((w) => w.kind >= 0 && w.kind <= 2 && w.rings.length >= 1)).toBe(true);
    const lakes = water.filter((w) => w.kind === 1);
    expect(lakes.length).toBeGreaterThan(0);
    // 环点数不固定（盆地外水体被裁剪到世界矩形），按面积判断“大型水面”
    const area = (p: Float32Array) => {
      let a = 0;
      for (let i = 0, n = p.length / 2; i < n; i++) {
        const j = (i + 1) % n;
        a += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
      }
      return Math.abs(a) / 2;
    };
    const big = lakes.filter((w) => area(w.rings[0]) > 1e6);
    expect(big.length).toBeGreaterThan(0);
    expect(big.every((w) => Number.isFinite(w.level) && w.level > -5 && w.level < 60)).toBe(true);
    // 钱塘江：盆地外的大型低水位水体
    expect(water.some((w) => w.kind === 1 && w.level < 6 && area(w.rings[0]) > 1e6)).toBe(true);
    // 所有点都在世界矩形内（含裁剪后的钱塘江）
    expect(water.every((w) => w.rings.every((p) => p.every((v) => Math.abs(v) <= HALF)))).toBe(true);
    // 至少有一处带岛的水体（多环）
    expect(water.some((w) => w.rings.length >= 2)).toBe(true);
    expect(water.filter((w) => w.kind === 2).every((w) => w.width > 0)).toBe(true);
  });

  it('trees.bin：条数、树种与尺寸', () => {
    const trees = parseTrees(toArrayBuffer(readDataFile('trees.bin')));
    expect(trees.count).toBe(meta.counts.trees);
    expect(trees.x.length).toBe(trees.count);
    let ok = true;
    for (let i = 0; i < trees.count; i++) {
      if (trees.species[i] > 4 || trees.size[i] === 0) ok = false;
    }
    expect(ok).toBe(true);
  });
});

describe('JSON 数据（真实烘焙数据）', () => {
  it('bridges.json：三种类型与坐标范围', () => {
    const bridges = JSON.parse(readDataFile('bridges.json').toString('utf8')) as Bridge[];
    expect(bridges.length).toBe(meta.counts.bridges);
    let ok = true;
    for (const b of bridges) {
      if (!['arch', 'flat', 'elevated'].includes(b.kind) || b.pts.length < 2 || !(b.len > 0)) ok = false;
      for (const p of b.pts) if (Math.abs(p[0]) > HALF || Math.abs(p[1]) > HALF) ok = false;
    }
    expect(ok).toBe(true);
    for (const k of ['arch', 'flat', 'elevated']) expect(bridges.some((b) => b.kind === k)).toBe(true);
  });

  it('landmarks.json：必含地标、精选 9 个且序号不重复', () => {
    const lms = JSON.parse(readDataFile('landmarks.json').toString('utf8')) as Landmark[];
    expect(lms.length).toBe(meta.counts.landmarks);
    const ids = new Set(lms.map((l) => l.id));
    expect(ids.size).toBe(lms.length);
    for (const id of ['baidi', 'sudi', 'nanshanlu', 'leifengta', 'duanqiao', 'baochuta', 'liuheta']) expect(ids.has(id)).toBe(true);
    const featured = lms.filter((l) => l.featured >= 0).map((l) => l.featured);
    expect(featured.length).toBe(9);
    expect(new Set(featured).size).toBe(9);
    expect(Math.min(...featured)).toBe(0);
    expect(Math.max(...featured)).toBe(8);
    expect(lms.every((l) => l.desc.length > 0 && l.cam.dist > 0)).toBe(true);
  });
});
