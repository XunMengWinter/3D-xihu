import * as THREE from 'three';
import { W, M_PER_DEG_LON } from '../../config';
import type { WorldData } from '../../data/loader';
import type { HeightField } from '../heightfield';
import { createLitMaterial } from '../materials';
import { Geo } from '../geo';
import { C, pagoda, brickPagoda, pavilion, hall, paifang, stonePagoda, zigzag, lotus, stelePavilion, stele } from './kit';
import type { RGB } from './kit';

export interface LandmarkSystem {
  group: THREE.Group;
  count: number;
}

function hash01(a: number, b: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * 程序化地标。坐标全部来自 OSM（地标表 + 缓存数据中的同名节点），
 * 不凭记忆摆放；孤山等景区内部的相对位置为近似值。
 */
export function createLandmarks(data: WorldData, hf: HeightField): LandmarkSystem {
  const group = new THREE.Group();
  group.name = 'landmarks';
  const material = createLitMaterial({ key: 'landmark', roughness: 0.82, noise: 0.16, snow: 1, wet: 0.6, glow: 1 });
  const wl = data.meta.waterLevel;
  const lm = new Map(data.landmarks.map((l) => [l.id, l]));
  const geo = (): Geo => new Geo({ color: 3, aGlow: 1 });
  let count = 0;

  const isLand = (x: number, z: number): boolean => !hf.inBasin(x, z) || hf.sdfAt(x, z) > 1.2;

  const addMesh = (name: string, g: Geo, x: number, y: number, z: number, rot: number): void => {
    if (!g.vertexCount) return;
    const mesh = new THREE.Mesh(g.build(), material);
    mesh.name = 'lm-' + name;
    mesh.position.set(x, y, z);
    mesh.rotation.y = rot;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    count++;
  };

  /** 在世界坐标 (x,z) 处放置构件；y 缺省取地面高度，水上建筑需显式给 y。 */
  const place = (name: string, x: number, z: number, rot: number, fn: (g: Geo) => void, y?: number): boolean => {
    if (y === undefined && !isLand(x, z)) return false;
    const g = geo();
    fn(g);
    if (!g.vertexCount) return false;
    addMesh(name, g, x, y ?? hf.heightAt(x, z), z, rot);
    return true;
  };
  const at = (id: string, dx: number, dz: number, rot: number, fn: (g: Geo) => void, y?: number): boolean => {
    const l = lm.get(id);
    if (!l) return false;
    return place(id, l.x + dx, l.z + dz, rot, fn, y);
  };

  // 院墙：按 16 m 分段贴地，合并到世界坐标几何
  const walls = new Map<string, Geo>();
  const wallLine = (name: string, x0: number, z0: number, x1: number, z1: number, h: number, color: RGB): void => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.ceil(len / 16));
    let g = walls.get(name);
    if (!g) {
      g = geo();
      walls.set(name, g);
    }
    for (let i = 0; i < n; i++) {
      const ax = x0 + ((x1 - x0) * i) / n;
      const az = z0 + ((z1 - z0) * i) / n;
      const bx = x0 + ((x1 - x0) * (i + 1)) / n;
      const bz = z0 + ((z1 - z0) * (i + 1)) / n;
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const seg = Math.hypot(bx - ax, bz - az);
      const rot = Math.atan2(-(bz - az), bx - ax);
      const gy = hf.heightAt(mx, mz);
      g.box(mx, gy - 8, mz, seg + 0.05, h + 8, 0.5, rot, { color, aGlow: 0 });
      g.box(mx, gy + h, mz, seg + 0.1, 0.28, 0.95, rot, { color: C.tile, aGlow: 0 });
    }
  };
  const wallBox = (name: string, cx: number, cz: number, w: number, d: number, h: number, color: RGB, gap = 0): void => {
    const hw = w / 2;
    const hd = d / 2;
    wallLine(name, cx - hw, cz - hd, cx + hw, cz - hd, h, color);
    wallLine(name, cx - hw, cz - hd, cx - hw, cz + hd, h, color);
    wallLine(name, cx + hw, cz - hd, cx + hw, cz + hd, h, color);
    if (gap > 0) {
      wallLine(name, cx - hw, cz + hd, cx - gap / 2, cz + hd, h, color);
      wallLine(name, cx + gap / 2, cz + hd, cx + hw, cz + hd, h, color);
    } else wallLine(name, cx - hw, cz + hd, cx + hw, cz + hd, h, color);
  };

  // ── 塔阁 ──
  at('leifengta', 0, 0, 0, (g) =>
    pagoda(g, { levels: 5, r0: 11.5, levelH: 9.6, taper: 0.87, eave: 3.6, eaveRise: 1.5, upturn: 1.2, wall: C.redDark, roof: C.bronze, trim: C.wood, baseH: 3.2, baseR: 18, balcony: true, spireH: 8, glowWall: 0.42, glowRoof: 0.2, topGlow: 1.3 }),
  );
  at('leifengta', 0, -52, Math.PI, (g) => hall(g, { w: 14, d: 7, wallH: 4.2, rise: 2.6, wall: C.redDark, roof: C.bronze, glow: 0.4 }));
  at('baochuta', 0, 0, 0, (g) => brickPagoda(g, { levels: 7, r0: 3.3, levelH: 5.4, taper: 0.93, brick: C.brick, trim: C.brickDark, baseH: 1.6, spireH: 6 }));
  at('chenghuangge', 0, 0, 0, (g) =>
    pagoda(g, { levels: 7, r0: 10.5, levelH: 4.3, taper: 0.93, eave: 3.4, eaveRise: 1.2, upturn: 1.3, wall: C.redDark, roof: C.tileGreen, trim: C.gold, baseH: 2.4, baseR: 16, balcony: true, spireH: 5, glowWall: 0.4, glowRoof: 0.2, topGlow: 1.2 }),
  );
  at('liuheta', 0, 0, 0, (g) =>
    pagoda(g, { levels: 13, r0: 8.6, levelH: 3.0, taper: 0.955, eave: 2.5, eaveRise: 0.9, upturn: 0.9, wall: C.red, roof: C.tile, trim: C.wood, baseH: 2, baseR: 13, balcony: true, spireH: 5.5, glowWall: 0.3, glowRoof: 0.12, topGlow: 0.8 }),
  );

  // ── 湖中 ──
  {
    const sx = (120.13974 - W.lon0) * M_PER_DEG_LON;
    const sz = -(30.23941 - W.lat0) * W.mPerDegLat;
    [90, 210, 330].forEach((a, i) => {
      const r = (a * Math.PI) / 180;
      place('santan-stone-' + i, sx + Math.cos(r) * 46, sz + Math.sin(r) * 46, 0, (g) => stonePagoda(g, 1.5), wl);
    });
    place('xianxianci', 824, -524, 0, (g) => hall(g, { w: 16, d: 8.5, wallH: 4.2, rise: 2.8, wall: C.white, roof: C.tile, glow: 0.3 }));
    place('kaiwangting', 801, -508, 0, (g) => pavilion(g, { sides: 6, r: 3.2, colH: 3.4, rise: 2.8, glow: 0.4 }));
    const gy = Math.max(hf.heightAt(824, -524), hf.heightAt(801, -508)) + 0.35;
    place(
      'jiuquqiao',
      812,
      -516,
      0,
      (g) =>
        zigzag(
          g,
          [
            [12, -8],
            [6, -8],
            [6, -2],
            [0, -2],
            [0, 4],
            [-6, 4],
            [-6, 8],
            [-11, 8],
          ],
          2.4,
          0,
          C.stoneLight,
          C.stone,
        ),
      gy,
    );
    const isl = lm.get('santanyinyue');
    if (isl)
      for (const dz of [60, 90, 120, 150, 30]) {
        if (place('woxinxiangyin', isl.x, isl.z + dz, 0, (g) => pavilion(g, { sides: 4, r: 3.4, colH: 3.2, rise: 2.6, rail: true, glow: 0.4 }))) break;
      }
  }
  at('huxinting', 0, 0, 0, (g) => pavilion(g, { sides: 4, r: 7, colH: 4.6, rise: 4.2, double: true, rail: true, glow: 0.55 }));
  at('ruangongdun', 0, 0, 0, (g) => pavilion(g, { sides: 6, r: 4, colH: 3.6, rise: 3, double: true, rail: true, glow: 0.45 }));
  at('ruangongdun', 16, -12, 0, (g) => hall(g, { w: 12, d: 6.5, wallH: 3.6, rise: 2.4, wall: C.white, roof: C.tile, glow: 0.3 }));
  at('jixianting', 0, 0, 0, (g) => {
    g.box(0, -3, 0, 13, 3.8, 13, 0, { color: C.stone, aGlow: 0 });
    const p = geo();
    pavilion(p, { sides: 4, r: 4.6, colH: 3.8, rise: 3.2, double: true, baseH: 0.8, rail: true, glow: 0.5 });
    g.append(p, new THREE.Matrix4());
  }, wl);
  {
    const l = lm.get('jixianting');
    if (l) {
      let x1 = NaN;
      for (let x = l.x + 9; x < l.x + 110; x += 3)
        if (hf.heightAt(x, l.z) > wl + 0.3) {
          x1 = x;
          break;
        }
      const len = x1 - (l.x + 6.5);
      if (len > 4) {
        const n = Math.max(2, Math.round(len / 9));
        const pts: [number, number][] = [];
        for (let i = 0; i <= n; i++) pts.push([6.5 + (len * i) / n, i === 0 || i === n ? 0 : i % 2 ? 2.2 : -2.2]);
        place('jixian-bridge', l.x, l.z, 0, (g) => zigzag(g, pts, 2.6, 0, C.stoneLight, C.stone), wl + 0.8);
      }
    }
  }

  // ── 园景 ──
  at('pinghuqiuyue', 0, 0, 0, (g) => {
    g.box(0, -3, 5, 20, 3.9, 18, 0, { color: C.stone, aGlow: 0 });
    const h = geo();
    hall(h, { w: 10, d: 5.5, wallH: 3.4, rise: 2.3, baseH: 0.9, wall: C.white, roof: C.tileGreen, glow: 0.45 });
    g.append(h, new THREE.Matrix4().makeTranslation(0, 0, 2));
  }, wl);
  place('yubeiting', 862, -1872, 0, (g) => stelePavilion(g, 2.6));
  at('louwailou', 0, 0, 0, (g) => hall(g, { w: 26, d: 12, wallH: 7, rise: 3.6, wall: C.white, roof: C.tileGreen, glow: 0.5, levels: 2 }));
  at('huagangguanyu', 0, 0, 0, (g) => pavilion(g, { sides: 4, r: 4.2, colH: 3.6, rise: 3, double: true, rail: true, glow: 0.4 }));
  at('huagangguanyu', -22, 10, 0, (g) => hall(g, { w: 16, d: 9, wallH: 4.2, rise: 2.8, wall: C.white, roof: C.tile, glow: 0.3 }));
  at('liulangwenying', 0, 0, 0, (g) => pavilion(g, { sides: 6, r: 3.6, colH: 3.4, rise: 2.8, double: true, rail: true, glow: 0.4 }));
  at('liulangwenying', 24, -12, 0, (g) => hall(g, { w: 14, d: 8, wallH: 4, rise: 2.6, wall: C.white, roof: C.tile, glow: 0.3 }));
  at('liulangwenying', -26, 14, 0, (g) => pavilion(g, { sides: 4, r: 3, colH: 3.2, rise: 2.5, glow: 0.35 }));
  at('yongjinmen', 0, 0, 0, (g) => paifang(g, 15, 8.5, C.stoneLight, C.tile));
  place('quyuan-a', -538, -1560, 0, (g) => pavilion(g, { sides: 6, r: 4, colH: 3.6, rise: 3, double: true, rail: true, glow: 0.4 }));
  place('quyuan-b', -69, -1434, 0, (g) => pavilion(g, { sides: 4, r: 3.6, colH: 3.4, rise: 2.8, rail: true, glow: 0.4 }));
  const lotusGeo = geo();
  const lotusAround = (x: number, z: number, seed: number): void => {
    for (let i = 0; i < 40; i++) {
      const a = hash01(seed, i) * Math.PI * 2;
      const r = 28 + hash01(seed + 3, i) * 85;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (hf.inBasin(px, pz) && hf.sdfAt(px, pz) < -3) lotus(lotusGeo, px, pz, 9, wl + 0.03, 24, seed * 100 + i);
    }
  };
  lotusAround(-538, -1560, 5);
  lotusAround(-69, -1434, 9);

  // ── 寺院 ──
  {
    const l = lm.get('yuewangmiao');
    if (l) {
      wallBox('yuewangmiao-wall', l.x, l.z, 58, 78, 3.6, C.red, 12);
      at('yuewangmiao', 0, 39, 0, (g) => hall(g, { w: 12, d: 6, wallH: 4, rise: 2.4, wall: C.red, roof: C.tile, glow: 0.4 }));
      at('yuewangmiao', 0, -6, 0, (g) => hall(g, { w: 24, d: 13, wallH: 6.2, rise: 4.2, wall: C.red, roof: C.tile, glow: 0.5, levels: 2 }));
      for (const s of [-1, 1]) at('yuewangmiao', s * 21, 10, (-s * Math.PI) / 2, (g) => hall(g, { w: 18, d: 7.5, wallH: 4.2, rise: 2.6, wall: C.red, roof: C.tile, glow: 0.3 }));
    }
    place('yuefeimu', -368, -1851, 0, (g) => {
      pavilion(g, { sides: 6, r: 3, colH: 3.2, rise: 2.6, glow: 0.3 });
      stele(g, 0, 0.6, 0, 1.8);
    });
  }
  {
    const l = lm.get('jingcisi');
    if (l) {
      wallBox('jingcisi-wall', l.x, l.z, 66, 96, 3.8, C.yellow, 12);
      at('jingcisi', 0, 48, 0, (g) => hall(g, { w: 12, d: 6, wallH: 4, rise: 2.4, wall: C.yellow, roof: C.tile, glow: 0.4 }));
      at('jingcisi', 0, 2, 0, (g) => hall(g, { w: 26, d: 15, wallH: 6.6, rise: 4.4, wall: C.yellow, roof: C.tile, glow: 0.5, levels: 2 }));
      at('jingcisi', 0, -32, 0, (g) => hall(g, { w: 22, d: 11, wallH: 5, rise: 3.2, wall: C.yellow, roof: C.tile, glow: 0.4 }));
      for (const s of [-1, 1]) at('jingcisi', s * 25, 12, (-s * Math.PI) / 2, (g) => hall(g, { w: 20, d: 7.5, wallH: 4.2, rise: 2.6, wall: C.yellow, roof: C.tile, glow: 0.3 }));
    }
  }
  {
    const l = lm.get('lingyinsi');
    if (l) {
      wallBox('lingyinsi-wall', l.x, l.z, 84, 124, 3.8, C.yellow, 14);
      place('tianwangdian', l.x, l.z + 50, 0, (g) => hall(g, { w: 20, d: 10, wallH: 5, rise: 3.2, wall: C.yellow, roof: C.tile, glow: 0.4 }));
      place('daxiongbaodian', l.x, l.z, 0, (g) => hall(g, { w: 30, d: 17, wallH: 7, rise: 5, wall: C.yellow, roof: C.tile, glow: 0.5, levels: 2 }));
      place('cangjinglou', l.x, l.z - 42, 0, (g) => hall(g, { w: 24, d: 11, wallH: 6, rise: 3.6, wall: C.yellow, roof: C.tile, glow: 0.4, levels: 2 }));
      for (const s of [-1, 1]) place('lingyin-peidian', l.x + s * 31, l.z + 10, (-s * Math.PI) / 2, (g) => hall(g, { w: 22, d: 8, wallH: 4.4, rise: 2.8, wall: C.yellow, roof: C.tile, glow: 0.3 }));
    }
  }
  {
    const l = lm.get('qianwangci');
    if (l) {
      wallBox('qianwangci-wall', l.x, l.z, 46, 58, 3.6, C.red, 10);
      at('qianwangci', 0, 29, 0, (g) => hall(g, { w: 10, d: 5.5, wallH: 3.8, rise: 2.3, wall: C.red, roof: C.tile, glow: 0.4 }));
      at('qianwangci', 0, -4, 0, (g) => hall(g, { w: 18, d: 11, wallH: 5.6, rise: 3.6, wall: C.red, roof: C.tile, glow: 0.45, levels: 2 }));
      for (const s of [-1, 1]) {
        at('qianwangci', s * 16, 6, (-s * Math.PI) / 2, (g) => hall(g, { w: 12, d: 6, wallH: 3.8, rise: 2.4, wall: C.red, roof: C.tile, glow: 0.3 }));
        at('qianwangci', s * 12, -20, 0, (g) => pavilion(g, { sides: 6, r: 2.8, colH: 3, rise: 2.4, glow: 0.3 }));
      }
    }
  }

  // ── 堤桥碑亭 ──
  {
    const b = data.bridges.find((q) => q.name === '断桥');
    if (b) {
      const p0 = b.pts[0];
      const p1 = b.pts[b.pts.length - 1];
      const east = p0[0] > p1[0] ? p0 : p1;
      const west = p0[0] > p1[0] ? p1 : p0;
      const dx = east[0] - west[0];
      const dz = east[1] - west[1];
      const len = Math.hypot(dx, dz) || 1;
      const tx = dx / len;
      const tz = dz / len;
      // 北侧法线（z 分量取负）
      let nx = -tz;
      let nz = tx;
      if (nz > 0) {
        nx = -nx;
        nz = -nz;
      }
      // 断桥残雪御碑亭：六角攒尖顶木构亭，通高约 4.6 m，位于断桥东端北侧
      search: for (let d = 8; d <= 44; d += 4)
        for (const off of [10, 13, 8])
          if (
            place('duanqiao-stele', east[0] + tx * d + nx * off, east[1] + tz * d + nz * off, 0, (g) => {
              pavilion(g, { sides: 6, r: 1.9, colH: 2.2, rise: 1.5, baseH: 0.5, glow: 0.3 });
              stele(g, 0, 0.5, 0, 1.8);
            })
          )
            break search;
    }
  }
  place('sudi-stele', 70, -955, 0, (g) => stelePavilion(g, 2.8));

  // ── 孤山（相对位置为近似） ──
  place('zhejiang-museum', 232, -1712, 0, (g) => hall(g, { w: 26, d: 13, wallH: 6.5, rise: 3.8, wall: C.white, roof: C.tile, glow: 0.3, levels: 2 }));
  place('xiling-yinshe', 225, -1745, 0, (g) => pavilion(g, { sides: 6, r: 3.2, colH: 3.2, rise: 2.6, glow: 0.3 }));
  place('xiling-hall', 250, -1745, 0, (g) => hall(g, { w: 11, d: 7, wallH: 3.8, rise: 2.4, wall: C.white, roof: C.tile, glow: 0.25 }));
  place('zhongshan-paifang', -46, -2182, 0, (g) => paifang(g, 12, 7.5, C.stoneLight, C.tile));

  // ── 山峦与村落 ──
  place('jianghu-huiguan', 2296, 189, 0, (g) => pavilion(g, { sides: 6, r: 4.5, colH: 3.8, rise: 3.2, double: true, rail: true, glow: 0.4 }));
  at('jiuxi', 0, 0, 0, (g) => pavilion(g, { sides: 4, r: 3.4, colH: 3.2, rise: 2.6, rail: true, glow: 0.3 }));
  at('jiuxi', 16, 8, 0, (g) => hall(g, { w: 12, d: 7, wallH: 3.8, rise: 2.4, wall: C.white, roof: C.tile, glow: 0.25, gable: true }));
  at('longjing', 0, 0, 0, (g) => hall(g, { w: 11, d: 7, wallH: 3.8, rise: 2.4, wall: C.white, roof: C.tile, glow: 0.25, gable: true }));
  at('longjing', 18, -10, 0.4, (g) => hall(g, { w: 10, d: 6.5, wallH: 3.6, rise: 2.3, wall: C.white, roof: C.tile, glow: 0.25, gable: true }));
  at('longjing', -14, 12, -0.3, (g) => hall(g, { w: 9, d: 6, wallH: 3.6, rise: 2.2, wall: C.white, roof: C.tile, glow: 0.25, gable: true }));
  at('hupao', 0, 0, 0, (g) => hall(g, { w: 14, d: 8, wallH: 4.2, rise: 2.8, wall: C.yellow, roof: C.tile, glow: 0.3 }));
  at('hupao', 16, -10, 0, (g) => pavilion(g, { sides: 6, r: 3, colH: 3.2, rise: 2.6, glow: 0.3 }));
  at('yuhuangshan', 0, 0, 0, (g) => pavilion(g, { sides: 6, r: 3.4, colH: 3.2, rise: 2.6, glow: 0.3 }));
  at('nangaofeng', 0, 0, 0, (g) => pavilion(g, { sides: 6, r: 3.2, colH: 3.2, rise: 2.6, glow: 0.3 }));
  at('beigaofeng', 0, 0, 0, (g) => hall(g, { w: 14, d: 8, wallH: 4.4, rise: 2.8, wall: C.yellow, roof: C.tile, glow: 0.35 }));
  at('beigaofeng', 0, -14, 0, (g) => pavilion(g, { sides: 6, r: 3, colH: 3.2, rise: 2.6, glow: 0.3 }));
  place('changqiao-ting', 1585, 596, 0, (g) => pavilion(g, { sides: 4, r: 3, colH: 3.2, rise: 2.5, glow: 0.35 }));

  for (const [name, g] of walls) addMesh(name, g, 0, 0, 0, 0);
  addMesh('lotus', lotusGeo, 0, 0, 0, 0);
  return { group, count };
}
