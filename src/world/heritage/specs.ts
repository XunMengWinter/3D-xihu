// 带名历史建筑的声明式规格入口。逐栋形制（层数、屋顶、墙面、标志构件）依据实景照片与公开资料，
// 调研记录见 data-cache/research/（不随仓库发布），每栋的 `basis` 写明依据。
import * as THREE from 'three';
import { Geo } from '../geo';
import type { Extras, V3 } from '../geo';
import { Frame, block, dormer, fbox, quad, tri, ex, balcony, porch, chimney, turret, arcade, faceDir, faceLen, facePoint, plainWall, wallEx, eaveSkirt, openPavilion, stonePagoda, KIND, P, WIN, tint } from './kit';
import type { BlockStyle, RGB, RoofKind } from './kit';
import { C, pavilion, sphere, stele, paifang } from '../landmarks/kit';
import type { Block, Obb } from './shapes';

export interface SpecCtx {
  g: Geo;
  /** 室内地坪标高（世界 y）。 */
  y: number;
  /** 基础埋深（米）。 */
  found: number;
  /** 匹配到的 OSM 轮廓外接矩形；未匹配到为 null。 */
  obb: Obb | null;
  /** 原点在轮廓外接矩形中心、局部 x 轴沿长轴的坐标系。 */
  frame: Frame;
  /** 轮廓分解出的矩形体块（按面积从大到小）。 */
  blocks: Block[];
  /** 烘焙数据给出的原始高度（米），仅作参考。 */
  h: number;
  /** 由建筑指向北山街中心线最近点的单位向量（世界坐标）。 */
  toRoad: [number, number];
  /** 由建筑指向最近水面的单位向量（世界坐标）。 */
  toWater: [number, number];
  /** 地面标高（世界 y）：在建筑之外放平台、水池等贴地构件时用。 */
  ground(x: number, z: number): number;
}

export interface NamedSpec {
  id: string;
  name: string;
  /** 锚点（世界坐标）：匹配最近的 OSM 轮廓并接管它。 */
  at: [number, number];
  /** 匹配半径（米），默认 8。 */
  radius?: number;
  /** 不接管任何轮廓（OSM 中该建筑没有轮廓时）。 */
  take?: false;
  /** 未匹配到轮廓时的朝向（弧度）。 */
  rot?: number;
  /** 形制依据。 */
  basis: string;
  build(c: SpecCtx): void;
}

// ── 样式与体块辅助 ──

/** 民国风基础样式：青砖 / 抹灰墙、坡屋顶或平顶女儿墙、竖长窗。 */
export function villa(o: Partial<BlockStyle> = {}): BlockStyle {
  return {
    storeys: 2,
    floorH: 3.4,
    bay: 3.4,
    win: WIN.tall,
    wall: P.greyBrick,
    trim: P.white,
    base: P.stone,
    roof: 'hip',
    tile: P.tileDark,
    rise: 0,
    overhang: 0.55,
    upturn: 0,
    curve: 0.5,
    plinth: 0.6,
    seed: 0.37,
    cornice: true,
    ...o,
  };
}

/** 江南风基础样式：白粉墙、黛瓦歇山 / 四坡顶、正脊、翼角起翘。 */
export function jiangnan(o: Partial<BlockStyle> = {}): BlockStyle {
  return {
    storeys: 1,
    floorH: 3.7,
    bay: 3.6,
    win: WIN.none,
    wall: P.white,
    trim: tint(P.white, 0.92),
    base: P.stone,
    roof: 'xieshan',
    tile: P.tileDark,
    rise: 0,
    overhang: 1.0,
    upturn: 0.45,
    curve: 0.38,
    plinth: 0.7,
    seed: 0.61,
    cornice: false,
    ridge: true,
    ...o,
  };
}

/** 立面编号：外法线最接近世界方向 (wx, wz) 的那一面。 */
export function faceToward(f: Frame, wx: number, wz: number): number {
  let best = 0;
  let bd = -Infinity;
  for (let k = 0; k < 4; k++) {
    const [dx, dz] = faceDir(k);
    const w = f.d(dx, 0, dz);
    const d = w[0] * wx + w[2] * wz;
    if (d > bd) {
      bd = d;
      best = k;
    }
  }
  return best;
}

export interface Mass {
  f: Frame;
  hw: number;
  hd: number;
  eave: number;
  top: number;
  style: BlockStyle;
}

/**
 * 在轮廓坐标系里放一个矩形体块：x / z 为相对轮廓中心的偏移（米，x 沿长轴），w × d 为尺寸，
 * rot 为附加转角，y 为抬高的地坪。toward 为正面朝向的世界方向（默认朝南）。
 */
export function mass(c: SpecCtx, s: BlockStyle, w: number, d: number, x = 0, z = 0, rot = 0, y = 0, toward: [number, number] = [0, 1], winFront?: number, found?: number): Mass {
  const p = c.frame.p(x, 0, z);
  const f = new Frame(p[0], c.y + y, p[2], c.frame.rot + rot);
  const st: BlockStyle = { ...s, front: faceToward(f, toward[0], toward[1]), winFront: winFront ?? s.winFront };
  // found 缺省取 c.found；叠放在下层体块顶面的同尺寸体块要传很小的 found，否则基座面会向下延伸盖住下层墙身
  const r = block(c.g, f, w / 2, d / 2, st, found ?? c.found);
  return { f, hw: w / 2, hd: d / 2, eave: r.eave, top: r.top, style: st };
}

/** 按 OSM 轮廓分解出的体块逐块建模（轮廓可信时用）。 */
export function fromFootprint(c: SpecCtx, s: BlockStyle, toward: [number, number] = [0, 1], winFront?: number): Mass[] {
  return c.blocks.map((b, i) => {
    const f = new Frame(b.cx, c.y, b.cz, b.rot);
    const st: BlockStyle = { ...s, seed: s.seed + i * 0.173, front: faceToward(f, toward[0], toward[1]), winFront: winFront ?? s.winFront };
    const r = block(c.g, f, b.hw, b.hd, st, c.found);
    return { f, hw: b.hw, hd: b.hd, eave: r.eave, top: r.top, style: st };
  });
}

/** 在已有体块的局部坐标系里再加一个体块（x / z 为该体块局部坐标，y 为抬高的地坪）。 */
export function massIn(c: SpecCtx, m: Mass, s: BlockStyle, w: number, d: number, x: number, z: number, y = 0, found?: number): Mass {
  const p = m.f.p(x, 0, z);
  const f = new Frame(p[0], m.f.y + y, p[2], m.f.rot);
  const st: BlockStyle = { ...s, front: m.style.front };
  const r = block(c.g, f, w / 2, d / 2, st, found ?? c.found);
  return { f, hw: w / 2, hd: d / 2, eave: r.eave, top: r.top, style: st };
}

/** 体块局部坐标中，朝世界方向 (wx, wz) 的那一端在局部 x / z 轴上的符号。 */
export function endSign(m: Mass, wx: number, wz: number): [number, number] {
  const ax = m.f.d(1, 0, 0);
  const az = m.f.d(0, 0, 1);
  return [ax[0] * wx + ax[2] * wz >= 0 ? 1 : -1, az[0] * wx + az[2] * wz >= 0 ? 1 : -1];
}

/** 体块某个立面外 dist 米处的世界坐标与朝向（朝向的局部 +z 指向立面外）。 */
export function frontOf(m: Mass, face: number, dist: number, at?: number): { x: number; z: number; rot: number } {
  const len = faceLen(face, m.hw, m.hd);
  const [lx, lz] = facePoint(face, m.hw, m.hd, at ?? len / 2, dist);
  const p = m.f.p(lx, 0, lz);
  const [dx, dz] = faceDir(face);
  const n = m.f.d(dx, 0, dz);
  return { x: p[0], z: p[2], rot: Math.atan2(n[0], n[2]) };
}

/** 在体块某个立面外做 n 级石台阶（自台基向外下行）。 */
export function stepsOn(c: SpecCtx, m: Mass, face: number, w: number, n: number, at?: number): void {
  const q = frontOf(m, face, 0, at);
  const f = new Frame(q.x, m.f.y + m.style.plinth + 0.12, q.z, q.rot);
  const e = ex(P.stone, KIND.stone);
  for (let i = 0; i < n; i++) fbox(c.g, f, 0, -(i + 1) * 0.17 - 1.4, (i + 0.5) * 0.32, w, 1.4, 0.32, e);
}

/** 石库门：条石门套 + 木门 + 石匾 + 小瓦顶。x / z / rot 为世界坐标与朝向（局部 +z 朝外）。 */
export function stoneGate(c: SpecCtx, x: number, z: number, rot: number, w = 2.2, h = 3.0, stone: RGB = P.stone): void {
  const f = new Frame(x, c.y, z, rot);
  const pw = 0.5;
  const e = ex(stone, KIND.stone);
  fbox(c.g, f, -(w / 2 + pw / 2), -2, 0, pw, h + 2, 0.62, e);
  fbox(c.g, f, w / 2 + pw / 2, -2, 0, pw, h + 2, 0.62, e);
  fbox(c.g, f, 0, h - 0.55, 0, w + pw * 2, 0.55, 0.64, e);
  quad(c.g, [f.p(-w / 2, 0, 0.2), f.p(w / 2, 0, 0.2), f.p(w / 2, h - 0.55, 0.2), f.p(-w / 2, h - 0.55, 0.2)], f.d(0, 0, 1), ex(P.wood, KIND.glass, 0.25));
  fbox(c.g, f, 0, h - 0.44, 0.33, w * 0.62, 0.32, 0.06, ex([0.78, 0.75, 0.68], KIND.stone));
  fbox(c.g, f, 0, h, 0, w + pw * 2 + 0.5, 0.2, 1.15, ex(P.tileDark, KIND.roof), true);
}

/** 院墙段（世界坐标）：墙身 + 瓦顶。 */
export function wallLine(c: SpecCtx, x0: number, z0: number, x1: number, z1: number, h = 2.6, color: RGB = P.white, cap: RGB = P.tileDark, y = c.y): void {
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len < 0.2) return;
  const f = new Frame((x0 + x1) / 2, y, (z0 + z1) / 2, Math.atan2(-(z1 - z0), x1 - x0));
  fbox(c.g, f, 0, -3, 0, len, h + 3, 0.42, plainWall(color), false);
  fbox(c.g, f, 0, h, 0, len + 0.12, 0.22, 0.86, ex(cap, KIND.roof), true);
}

/** 老虎窗：开在体块正面（face）所在的坡面上。 */
export function dormersOn(c: SpecCtx, m: Mass, n: number, face = m.style.front ?? 0, w = 1.3): void {
  const longZ = m.hd > m.hw;
  const f2 = longZ ? new Frame(m.f.cx, m.f.y, m.f.cz, m.f.rot + Math.PI / 2) : m.f;
  const halfLen = longZ ? m.hd : m.hw;
  const halfDepth = longZ ? m.hw : m.hd;
  const sz = longZ ? (face === 1 ? 1 : -1) : face === 0 ? -1 : 1;
  const yD = m.eave + (m.top - m.eave) * 0.5;
  for (let i = 0; i < n; i++) {
    const x = -halfLen + ((i + 1) * 2 * halfLen) / (n + 1);
    dormer(c.g, f2, x, yD, sz * halfDepth * 0.5, sz, m.style, w);
  }
}

/** 体块正面立面长度。 */
export const frontLen = (m: Mass): number => faceLen(m.style.front ?? 0, m.hw, m.hd);

/**
 * 把 landmarks/kit 生成的构件（亭、牌坊、碑等）并入历史建筑几何。
 * 构件几何只有 color / aGlow 属性，这里按 kind 归类（默认线脚类，不画窗格）。
 */
export function appendKit(c: SpecCtx, other: Geo, m: THREE.Matrix4, kind: number = KIND.trim): void {
  const bg = other.build();
  const pos = bg.getAttribute('position');
  const nor = bg.getAttribute('normal');
  const col = bg.getAttribute('color');
  const glow = bg.getAttribute('aGlow');
  const idx = bg.getIndex();
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const ids: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(m);
    n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
    ids.push(
      c.g.v(p.x, p.y, p.z, n.x, n.y, n.z, {
        color: col ? [col.getX(i), col.getY(i), col.getZ(i)] : [1, 1, 1],
        aGlow: glow ? glow.getX(i) : 0,
        aKind: kind,
      }),
    );
  }
  if (idx) for (let i = 0; i + 2 < idx.count; i += 3) c.g.tri(ids[idx.getX(i)], ids[idx.getX(i + 1)], ids[idx.getX(i + 2)]);
  bg.dispose();
}

/** 以世界坐标 (x, y, z) 为原点、绕 Y 轴旋转 rot 的变换矩阵。 */
export const place = (x: number, y: number, z: number, rot = 0): THREE.Matrix4 =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot), new THREE.Vector3(1, 1, 1));

// ── 北山街东段与断桥（调研 R3）──
const R3: NamedSpec[] = [
  {
    id: 'rulu',
    name: '如庐',
    at: [990.9, -2619.2],
    basis: '北山街34号。1941年改建的三开间进深三间中式平房：方形对称平面、转角楼、中内门廊，东南西三面大台阶；白粉墙、小青瓦坡顶；石库门门楣刻"如庐"，院墙青瓦压顶。调研 R3（confidence medium；屋顶形制无照片确证，按四坡顶处理）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.7, bay: 3.4, roof: 'hip', win: WIN.none, winFront: WIN.lattice, plinth: 1.0, overhang: 0.9, upturn: 0.3, seed: 0.21 });
      const [m] = fromFootprint(c, s, c.toRoad);
      const front = m.style.front ?? 0;
      stepsOn(c, m, front, 3.6, 6);
      stepsOn(c, m, (front + 1) % 4, 3.2, 6);
      stepsOn(c, m, (front + 3) % 4, 3.2, 6);
      const g = frontOf(m, front, 9);
      stoneGate(c, g.x, g.z, g.rot, 2.2, 3.0);
      const tx = Math.cos(g.rot);
      const tz = -Math.sin(g.rot);
      for (const sg of [1, -1]) wallLine(c, g.x + tx * sg * 1.6, g.z + tz * sg * 1.6, g.x + tx * sg * 7.5, g.z + tz * sg * 7.5, 2.6);
    },
  },
  {
    id: 'runlu',
    name: '润庐',
    at: [1043.6, -2648.2],
    basis: '宝石山前山路1号，1932年西式花园别墅：两层三开间，砖石木混合结构，外墙水泥拉毛（米黄），钢结构门窗；红褐色机平瓦坡顶；东南角转角屋下为客厅上为平台（平顶露台 + 几何镂空女儿墙）；二层挑出阳台；弧形柱廊；块石护坡基座，院墙与黑色铸铁栅栏。调研 R3（confidence high）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.4, bay: 3.6, wall: P.cream, trim: tint(P.cream, 1.1), roof: 'hip', tile: P.tileRed, win: WIN.tall, plinth: 1.3, overhang: 0.5, seed: 0.44, base: P.stoneDark });
      const [m] = fromFootprint(c, s, c.toRoad);
      const front = m.style.front ?? 0;
      const len = frontLen(m);
      porch(c.g, m.f, front, m.hw, m.hd, m.style, len / 2, 3.6, 1.9);
      balcony(c.g, m.f, front, m.hw, m.hd, len / 2, 4.2, m.style.plinth + m.style.floorH, 1.25, P.white);
      // 东南角转角屋：下为客厅、上为平台
      const [sx, sz] = endSign(m, 1, 1);
      massIn(c, m, { ...s, storeys: 1, roof: 'flat', parapet: 1.05, win: WIN.strip, overhang: 0 }, 5.4, 5.4, sx * (m.hw + 1.4), sz * (m.hd + 1.4));
    },
  },
  {
    id: 'qianjiang',
    name: '钱江餐厅（坚匏别墅一翼）',
    at: [1079, -2690.5],
    basis: '北山街32号一带。OSM 标 amenity=restaurant，调研判断为坚匏别墅（1903年刘锦藻别业）院落内沿坡的一翼：单层、白粉墙（风化发黑）、小青瓦坡顶、阶梯状马头墙、石库门嵌石匾、红褐木框矩形窗、红褐石台阶。调研 R3（confidence low，单体归属存疑）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.5, bay: 3.2, roof: 'hard-gable', wall: tint(P.white, 0.88), win: WIN.tall, plinth: 0.8, overhang: 0.6, upturn: 0.15, curve: 0.46, seed: 0.52 });
      const [m] = fromFootprint(c, s, c.toRoad);
      const front = m.style.front ?? 0;
      const g = frontOf(m, front, 6.5);
      stoneGate(c, g.x, g.z, g.rot, 2.0, 2.9, [0.5, 0.36, 0.3]);
      const tx = Math.cos(g.rot);
      const tz = -Math.sin(g.rot);
      for (const sg of [1, -1]) wallLine(c, g.x + tx * sg * 1.5, g.z + tz * sg * 1.5, g.x + tx * sg * 6, g.z + tz * sg * 6, 2.4, tint(P.white, 0.88));
    },
  },
  {
    id: 'qinghua',
    name: '青花小馆',
    at: [1158.4, -2670.5],
    basis: '北山街31号，原"青竹茶舍"改建的白墙黑瓦二层洋楼：左侧平顶体块（正面开横向大观景窗）+ 右侧双坡小青瓦体块，二层露台配玻璃栏杆，平顶门头嵌石匾，左侧青砖灰瓦中式小门楼。OSM 轮廓 11.5×4.5 m 只对应沿街一段翼部，主体按实景外扩。调研 R3（confidence medium）。',
    build(c) {
      const base = villa({ storeys: 2, floorH: 3.3, bay: 3.2, wall: P.white, trim: tint(P.white, 0.94), win: WIN.tall, plinth: 0.5, cornice: false, seed: 0.63 });
      // 主体背离街道偏移，避免压到路面
      const az = c.frame.d(0, 0, 1);
      const sz = az[0] * c.toRoad[0] + az[2] * c.toRoad[1] >= 0 ? 1 : -1;
      const zc = -sz * 1.6;
      const flat = mass(c, { ...base, roof: 'flat', parapet: 0.9, win: WIN.tall }, 7.4, 8.6, -3.7, zc, 0, 0, c.toRoad, WIN.strip);
      const gab = mass(c, { ...base, roof: 'gable', tile: P.tileDark, overhang: 0.5 }, 7.4, 8.6, 3.7, zc, 0, 0, c.toRoad, WIN.tall);
      // 二层露台（玻璃栏杆）
      balcony(c.g, flat.f, flat.style.front ?? 0, flat.hw, flat.hd, frontLen(flat) / 2, frontLen(flat) * 0.8, flat.style.plinth + flat.style.floorH, 1.3, [0.72, 0.8, 0.84]);
      // 平顶门头
      const q = frontOf(gab, gab.style.front ?? 0, 1.1);
      const f = new Frame(q.x, c.y, q.z, q.rot);
      fbox(c.g, f, 0, 0, 0, 3.4, 3.1, 1.4, plainWall(P.white), false);
      fbox(c.g, f, 0, 3.1, 0, 3.9, 0.25, 1.8, ex(P.stone, KIND.trim), true);
      void gab;
    },
  },
  {
    id: 'qinghua-2',
    name: '青花小馆（沿街翼）',
    at: [1159.1, -2666.0],
    radius: 3,
    basis: '青花小馆院落的沿街翼部（OSM 14.4×2.6 m）。按白粉墙、小青瓦硬山顶处理。调研 R3（confidence medium）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.3, bay: 3.0, roof: 'hard-gable', wall: P.white, win: WIN.tall, plinth: 0.4, overhang: 0.5, upturn: 0.1, curve: 0.46, seed: 0.67 }), c.toRoad);
    },
  },
  {
    id: 'beishan-xiaoqu',
    name: '北山路小区',
    at: [1192.4, -2676.2],
    basis: 'OSM 仅标 building=residential；房天下资料为 1985 年起建、2000 年交房的普通现代住宅（容积率 2.2，户型 44–61 ㎡）。未找到可确认的外观照片，按浅色方盒子住宅处理。调研 R3（confidence low）。',
    build(c) {
      fromFootprint(c, villa({ storeys: 5, floorH: 3.0, bay: 3.4, wall: tint(P.cream, 1.03), trim: tint(P.cream, 0.9), roof: 'flat', parapet: 1.0, win: WIN.square, plinth: 0.4, cornice: false, seed: 0.17 }), c.toRoad);
    },
  },
  {
    id: 'shisanjianlou',
    name: '十三间楼',
    at: [1250.1, -2710.3],
    basis: '北山街27号（近断桥），现为茶楼餐厅。门楼白粉墙 + 小青瓦挑檐 + 矩形木门洞 + 竖匾 + 粗石高台阶；主体临水一侧为现代大玻璃窗与二层平顶露台（黑色金属栏杆）；右侧深褐毛石挡土墙；院内另有单层歇山顶木构水榭。历史木构立面已大幅现代化改写。调研 R3（confidence medium）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.4, bay: 3.4, wall: P.white, trim: tint(P.white, 0.92), roof: 'hip', tile: P.tileDark, win: WIN.tall, plinth: 0.9, overhang: 0.6, seed: 0.29, cornice: false });
      const [m] = fromFootprint(c, s, c.toWater, WIN.strip);
      const front = m.style.front ?? 0;
      // 临水侧二层平顶露台
      balcony(c.g, m.f, front, m.hw, m.hd, frontLen(m) / 2, frontLen(m) * 0.86, m.style.plinth + m.style.floorH, 1.4, P.iron);
      // 门楼（朝北山街）
      const back = faceToward(m.f, -c.toRoad[0], -c.toRoad[1]);
      const g = frontOf(m, back, 7);
      stoneGate(c, g.x, g.z, g.rot, 2.4, 3.4);
      stepsOn(c, m, back, 3.0, 5);
    },
  },
  {
    id: 'jiangjingguo',
    name: '蒋经国旧居',
    at: [1435.7, -2698.8],
    basis: '北山街（石函路）8号，20世纪30年代西式二层砖木结构别墅：灰色清水青砖墙、深灰小青瓦坡屋顶，立面多折角，檐下白色挑檐线脚与砖砌叠涩腰线，一层出挑瓦质腰檐 / 门廊，屋顶三角形老虎窗，竖向矩形窗（红棕窗框）；副楼二层设白色宝瓶柱栏杆观景露台；院墙为红褐色虎皮石砌筑、墙头覆小青瓦，门柱顶设四角攒尖小青瓦灯亭。调研 R3（confidence high）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.5, bay: 3.3, wall: P.greyBrick, trim: P.white, roof: 'hip', tile: P.tileDark, win: WIN.tall, plinth: 0.9, overhang: 0.5, seed: 0.71 });
      const ms = fromFootprint(c, s, c.toRoad);
      const m = ms[0];
      const front = m.style.front ?? 0;
      porch(c.g, m.f, front, m.hw, m.hd, m.style, frontLen(m) / 2, 3.4, 1.8);
      dormersOn(c, m, 2, front);
      if (ms[1]) {
        const a = ms[1];
        balcony(c.g, a.f, a.style.front ?? 0, a.hw, a.hd, frontLen(a) / 2, frontLen(a) * 0.7, a.style.plinth + a.style.floorH, 1.2, P.white);
      }
      // 虎皮石院墙 + 门柱灯亭
      const g = frontOf(m, front, 8);
      const tx = Math.cos(g.rot);
      const tz = -Math.sin(g.rot);
      for (const sg of [1, -1]) {
        wallLine(c, g.x + tx * sg * 1.7, g.z + tz * sg * 1.7, g.x + tx * sg * 9, g.z + tz * sg * 9, 2.4, P.redBrick, P.tileDark);
        const f = new Frame(g.x + tx * sg * 1.4, c.y, g.z + tz * sg * 1.4, g.rot);
        fbox(c.g, f, 0, -2, 0, 0.62, 5.0, 0.62, ex(P.redBrick, KIND.stone));
        turret(c.g, f, 0, 0, 0.46, 3.0, 0.5, 4, P.white, P.tileDark, 0.3);
      }
    },
  },
  {
    id: 'jiangjingguo-east',
    name: '蒋经国旧居东侧邻楼',
    at: [1453, -2688],
    basis: '石函路口、紧贴蒋经国旧居院落东侧的二层四坡顶小楼（OSM building=retail、levels=2、roof:shape=hipped）。未查到确名与确证照片，按青灰砖墙、二层、四坡深灰瓦处理。调研 R3（confidence medium）。',
    build(c) {
      fromFootprint(c, villa({ storeys: 2, floorH: 3.4, bay: 3.3, wall: P.greyBrick, trim: P.white, roof: 'hip', tile: P.tileDark, win: WIN.tall, plinth: 0.7, seed: 0.39 }), c.toRoad);
    },
  },
  {
    id: 'wanghulou',
    name: '望湖楼',
    at: [1589.5, -2742.7],
    basis: '北山街2号，断桥东侧。始建967年（看经楼），现存为1985年参照清代形制重建：双层木构楼阁，面阔五间，通高12 m；花岗岩条石基座与石栏杆踏步；青瓦单檐歇山顶、翼角大幅起翘；一层开敞木柱廊，二层四周挑出木廊并设回纹镂空木栏杆；檐下悬"望湖楼"黑底金字匾；约12 m曲廊连辅楼餐秀阁，另有攒尖小亭。调研 R3（confidence high）。',
    build(c) {
      const wood: RGB = [0.33, 0.16, 0.1];
      const s = jiangnan({ storeys: 2, floorH: 4.3, bay: 3.5, wall: wood, trim: P.redWood, roof: 'xieshan', tile: P.tileDark, win: WIN.lattice, plinth: 1.3, base: P.stone, overhang: 1.3, upturn: 0.95, curve: 0.36, seed: 0.83 });
      const [m] = fromFootprint(c, s, c.toWater, WIN.lattice);
      // 二层四周挑出木廊
      for (let k = 0; k < 4; k++) {
        const len = faceLen(k, m.hw, m.hd);
        balcony(c.g, m.f, k, m.hw, m.hd, len / 2, len, m.style.plinth + m.style.floorH, 1.2, P.redWood);
      }
      // 一层木柱廊
      const front = m.style.front ?? 0;
      const n = 5;
      const colE = ex(P.redWood, KIND.trim);
      for (let i = 0; i <= n; i++) {
        const q = frontOf(m, front, 1.2, (i / n) * frontLen(m));
        c.g.prism(q.x, m.f.y + m.style.plinth, q.z, 0.24, 0.2, m.f.y + m.style.plinth + m.style.floorH - 0.2, 6, 0, colE, false);
      }
      stepsOn(c, m, front, 5, 7);
    },
  },
  {
    id: 'duanqiao-yubeiting',
    name: '断桥残雪御碑亭',
    at: [1419.8, -2661],
    basis: '断桥东端北侧。清代风格单檐六角攒尖顶木构亭：亭面约7.5 ㎡、通高4.6 m，灰青筒瓦、戗脊起翘带宝顶，6根红漆圆木柱 + 石柱础，柱头木挂落、亭周木栏杆，坐落于低矮六边形石台基与伸入湖面的石质驳岸平台，亭心立"断桥残雪"御碑。OSM 的 13.2×9.9 m 轮廓含亭子与石台基。调研 R3（confidence medium）。',
    build(c) {
      const g = new Geo({ color: 3, aGlow: 1 });
      pavilion(g, { sides: 6, r: 1.6, colH: 2.3, rise: 1.5, baseH: 0.5, rail: true, glow: 0.3, col: C.red, roof: C.tile });
      stele(g, 0, 0.5, 0, 1.8);
      appendKit(c, g, place(c.frame.cx, c.y, c.frame.cz, 0));
      c.g.prism(c.frame.cx, c.y - 2.5, c.frame.cz, 5.2, 5.2, c.y + 0.25, 6, 0, ex(P.stone, KIND.stone), true);
    },
  },
];


// ── 孤山与白堤（调研 R4）用到的辅助 ──

const WOOD_RED: RGB = [0.42, 0.13, 0.09];
const WOOD_DARK: RGB = [0.3, 0.17, 0.11];
const TILE_YELLOW: RGB = [0.72, 0.5, 0.17];
const TILE_BROWN: RGB = [0.33, 0.22, 0.16];
const CREAM_TILE: RGB = [0.86, 0.82, 0.72];
const STUCCO_WARM: RGB = [0.83, 0.73, 0.52];
const MUSEUM_RED: RGB = [0.45, 0.12, 0.1];

interface Tier {
  w: number;
  d: number;
  h: number;
  roof?: RoofKind;
  win?: number;
  wall?: RGB;
}

/**
 * 楼阁式体块：自下而上逐层收分，层间出腰檐，顶层起屋顶。f 为最下层的坐标系；
 * noSkirt 为 true 时层间不出檐（同一轮廓的两层楼）。
 */
function tieredAt(c: SpecCtx, f: Frame, s: BlockStyle, tiers: Tier[], toward: [number, number], o: { winFront?: number; skirt?: number; skirtO?: number; noSkirt?: boolean } = {}): Mass[] {
  const out: Mass[] = [];
  const front = faceToward(f, toward[0], toward[1]);
  let y = 0;
  tiers.forEach((t, i) => {
    const last = i === tiers.length - 1;
    const st: BlockStyle = { ...s, storeys: 1, floorH: t.h, plinth: i === 0 ? s.plinth : 0, roof: last ? (t.roof ?? s.roof) : 'none', win: t.win ?? s.win, wall: t.wall ?? s.wall, front };
    if (o.winFront !== undefined) st.winFront = o.winFront;
    const ff = new Frame(f.cx, f.y + y, f.cz, f.rot);
    const r = block(c.g, ff, t.w / 2, t.d / 2, st, i === 0 ? c.found : 1);
    const m: Mass = { f: ff, hw: t.w / 2, hd: t.d / 2, eave: r.eave, top: r.top, style: st };
    out.push(m);
    if (!last) {
      if (o.noSkirt) y += m.eave;
      else {
        const rise = o.skirt ?? 1.1;
        eaveSkirt(c.g, ff, m.hw, m.hd, m.eave, rise, o.skirtO ?? s.overhang, s.upturn, s.curve, s.tile, s.trim);
        y += m.eave + rise * 0.8;
      }
    }
  });
  return out;
}

/** 檐廊柱列：沿体块某个立面外 d 米立一排圆柱（柱脚在台基面、柱顶到檐口），可选美人靠栏杆。 */
function colonnade(c: SpecCtx, m: Mass, face: number, d: number, n: number, o: { rail?: boolean; col?: RGB; r?: number } = {}): void {
  const len = faceLen(face, m.hw, m.hd);
  const col = o.col ?? m.style.column ?? P.redWood;
  const colE = ex(col, KIND.trim);
  const rr = o.r ?? 0.2;
  const y0 = m.f.y + m.style.plinth;
  const [dx, dz] = faceDir(face);
  const out = m.f.d(dx, 0, dz);
  const back: [number, number, number] = [-out[0], 0, -out[2]];
  for (let i = 0; i <= n; i++) {
    const q = frontOf(m, face, d, (i / n) * len);
    c.g.prism(q.x, y0, q.z, rr, rr * 0.88, m.f.y + m.eave - 0.15, 8, 0, colE, false);
    if (o.rail && i < n) {
      const b = frontOf(m, face, d, ((i + 1) / n) * len);
      for (const dir of [out, back]) quad(c.g, [[q.x, y0 + 0.35, q.z], [b.x, y0 + 0.35, b.z], [b.x, y0 + 0.85, b.z], [q.x, y0 + 0.85, q.z]], dir, colE);
    }
  }
}

/** 凸出立面的灰瓦双坡门廊（屋脊垂直于立面）。 */
function gablePorch(c: SpecCtx, m: Mass, s: BlockStyle, pw: number, pd: number, at?: number): void {
  const q = frontOf(m, m.style.front ?? 0, pd / 2 - 0.8, at);
  const f = new Frame(q.x, m.f.y, q.z, q.rot);
  block(c.g, f, pw / 2, pd / 2, { ...s, storeys: 1, roof: 'gable', win: WIN.none, upturn: 0, overhang: 0.6 }, c.found);
}

/** 四角亭与体块坐标系对齐时的多边形转角。 */
const sqRot = (f: Frame): number => -f.rot - Math.PI / 4;

/** 假山立峰（太湖石）：几段错落的棱柱叠成。 */
function rockPeak(c: SpecCtx, x: number, z: number, h: number, seed: number): void {
  const e = ex([0.52, 0.51, 0.48], KIND.stone);
  const n = 5;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const r = 0.9 - t * 0.55 + Math.sin(seed * 7.3 + i * 2.1) * 0.12;
    const y0 = c.y - 1 + t * h;
    c.g.prism(x + Math.sin(seed * 3.1 + i) * 0.25, y0, z + Math.cos(seed * 5.7 + i) * 0.25, r, r * 0.8, y0 + h / n + 0.15, 6, seed + i * 0.7, e, true);
  }
}

/** 方池石栏（池水由地形水体表现，这里只做条石池沿）。 */
function poolCurb(c: SpecCtx, x: number, z: number, rot: number, w: number, d: number, h = 0.45): void {
  const f = new Frame(x, c.ground(x, z), z, rot);
  const e = ex(P.stone, KIND.stone);
  const t = 0.45;
  fbox(c.g, f, 0, -1.5, -d / 2, w, h + 1.5, t, e);
  fbox(c.g, f, 0, -1.5, d / 2, w, h + 1.5, t, e);
  fbox(c.g, f, -w / 2, -1.5, 0, t, h + 1.5, d, e);
  fbox(c.g, f, w / 2, -1.5, 0, t, h + 1.5, d, e);
}

/** 楼外楼：白粉墙、朱红梁柱、大玻璃、歇山大挑檐。 */
function louwailouStyle(seed: number, storeys = 2): BlockStyle {
  return jiangnan({ storeys, floorH: 4.0, bay: 3.6, wall: P.white, trim: P.redWood, win: WIN.tall, plinth: 0.6, base: P.stone, roof: 'xieshan', tile: P.tileDark, overhang: 1.2, upturn: 0.8, curve: 0.36, seed, column: P.redWood });
}

/** 浙江省博物馆：米白面砖墙身、深红梁柱与腰檐、灰黑筒瓦多重檐歇山。 */
function zheboStyle(seed: number): BlockStyle {
  return jiangnan({ storeys: 1, floorH: 4.2, bay: 3.6, wall: CREAM_TILE, trim: MUSEUM_RED, win: WIN.strip, plinth: 0.9, base: P.stone, roof: 'xieshan', tile: P.tileDark, overhang: 1.3, upturn: 0.7, curve: 0.38, seed, column: MUSEUM_RED, ridge: true });
}

/** 在轮廓分解出的第 i 个体块上建楼阁式体块。 */
function tieredOn(c: SpecCtx, i: number, s: BlockStyle, tiers: Tier[], toward: [number, number], o: { winFront?: number; skirt?: number; skirtO?: number; noSkirt?: boolean } = {}): Mass[] {
  const b = c.blocks[i];
  return tieredAt(c, new Frame(b.cx, c.y, b.cz, b.rot), s, tiers, toward, o);
}
// ── 孤山与白堤（调研 R4）──
const R4: NamedSpec[] = [
  {
    id: 'pinghu-yushulou',
    name: '平湖秋月·御书楼',
    at: [859.9, -1866.5],
    radius: 4,
    basis: '清康熙三十八年（1699）由龙王堂改建。重檐歇山顶两层木构，面阔三间，外环檐廊；暗红木构、二层连续竖长方形花格窗、青灰小青瓦、镂空灰塑正脊；楼前石砌平台凸出湖面。OSM 轮廓 17.1×11.1 m（way 1470146566）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ wall: [0.36, 0.14, 0.1], trim: P.redWood, win: WIN.lattice, plinth: 0.9, base: P.stone, overhang: 1.3, upturn: 0.9, curve: 0.36, seed: 0.83, column: P.redWood, ridge: true });
      const toward: [number, number] = [-0.7, 0.72];
      const ms = tieredAt(c, c.frame, s, [{ w: 17.1, d: 11.1, h: 4.0 }, { w: 13.4, d: 7.4, h: 3.3, roof: 'xieshan' }], toward, { skirt: 1.2 });
      const lo = ms[0];
      const up = ms[1];
      colonnade(c, lo, lo.style.front ?? 0, 1.15, 5, { rail: true, col: P.redWood });
      for (let k = 0; k < 4; k++) {
        const len = faceLen(k, up.hw, up.hd);
        balcony(c.g, up.f, k, up.hw, up.hd, len / 2, len, 0.05, 1.0, P.redWood);
      }
      // 凸出湖面的石砌观景平台（沿屋脊方向向东南）
      fbox(c.g, lo.f, -(lo.hw + 4.5), -3.5, 0, 9, 3.5 + s.plinth - 0.1, lo.hd * 1.7, ex(P.stone, KIND.stone), true);
    },
  },
  {
    id: 'pinghu-yubeiting',
    name: '平湖秋月·御碑亭',
    at: [863.7, -1890.9],
    radius: 3,
    basis: '四角攒尖顶木构方亭，面积 15.21 ㎡、通高 5.6 m；红褐木柱、石柱础，亭心立康熙御碑（1980 年按原尺度摹刻重立），四周红褐木方格矮护栏。OSM 轮廓 5.8×6.1 m（way 1470146567）。调研 R4（confidence high）。',
    build(c) {
      openPavilion(c.g, c.frame, { sides: 4, r: 2.1, colH: 2.9, rise: 2.0, baseH: 0.7, rail: true, col: P.redWood, rot: sqRot(c.frame), found: c.found });
      const g = new Geo({ color: 3, aGlow: 1 });
      stele(g, 0, 0.7, 0, 1.9);
      appendKit(c, g, place(c.frame.cx, c.y, c.frame.cz, c.frame.rot));
    },
  },
  {
    id: 'yueboting',
    name: '月波亭',
    at: [840, -1857],
    take: false,
    rot: Math.PI / 2,
    basis: '御书楼西曲桥头、水院西界，坐西面东、面阔三间的歇山顶木构敞轩，架于湖面之上，柱间设美人靠；深灰瓦大翘角、镂空脊饰、石构架空挑台。OSM 仅有节点（852.7,-1863.7），落在御书楼轮廓西角内，按水院西缘（840,-1857）落位。调研 R4（confidence high，位置为推定）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.3, bay: 3.3, wall: P.white, win: WIN.none, plinth: 0.9, base: P.stone, overhang: 1.2, upturn: 0.85, curve: 0.36, seed: 0.57, ridge: true });
      const m = mass(c, { ...s, winFront: WIN.arcade }, 10, 5.2, 0, 0, 0, 0, [1, 0]);
      const front = m.style.front ?? 0;
      colonnade(c, m, front, 0.9, 3, { rail: true, col: WOOD_DARK });
      stepsOn(c, m, front, 3.2, 4);
    },
  },
  {
    id: 'meihexuan',
    name: '梅鹤轩',
    at: [799.5, -1817.8],
    take: false,
    rot: 0.815,
    basis: '原哈同「罗苑」私家花园建筑，1956 年划入平湖秋月景区。单层歇山顶、飞檐翘角，深色圆木柱、檐下几何镂空挂落，临水一圈回纹木栏杆；四周环绕回廊，临湖一侧设美人靠。OSM 仅有节点。调研 R4（confidence medium）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.5, bay: 3.6, wall: P.white, win: WIN.none, plinth: 0.8, base: P.stone, overhang: 1.2, upturn: 0.8, curve: 0.36, seed: 0.48, ridge: true });
      const m = mass(c, { ...s, winFront: WIN.lattice }, 12, 6.4, 0, 0, 0, 0, [0.728, 0.685]);
      const front = m.style.front ?? 0;
      colonnade(c, m, front, 1.0, 3, { rail: true, col: WOOD_DARK });
      colonnade(c, m, (front + 1) % 4, 1.0, 1, { col: WOOD_DARK });
      colonnade(c, m, (front + 3) % 4, 1.0, 1, { col: WOOD_DARK });
    },
  },
  {
    id: 'mingjianlou',
    name: '明鉴楼（逸云寄庐）',
    at: [842.8, -1918.0],
    radius: 3,
    basis: '孤山路 2 号，1927 年建中西合璧花园别墅：暖黄抹灰外墙、白色窗套线脚、深红褐木百叶窗，中式大翘角琉璃瓦歇山顶与西式烟囱；中央三层方塔 + 两侧两层错落翼楼，二三层有石栏杆露台；正立面爱奥尼克立柱。OSM 轮廓 20.4×14.8 m（way 1466923702）。调研 R4（confidence high）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.5, bay: 3.4, wall: STUCCO_WARM, trim: P.white, roof: 'xieshan', tile: TILE_YELLOW, win: WIN.tall, plinth: 0.8, overhang: 0.9, upturn: 0.55, curve: 0.42, cornice: false, seed: 0.66, column: P.white, ridge: true });
      const ms = fromFootprint(c, s, [0, 1]);
      const m = ms[0];
      const front = m.style.front ?? 0;
      // 中央三层方塔
      massIn(c, m, { ...s, storeys: 3 }, 7.4, 7.4, 0, 0);
      // 正立面八根立柱 + 二层石栏杆露台
      colonnade(c, m, front, 1.5, 7, { col: P.white, r: 0.25 });
      balcony(c.g, m.f, front, m.hw, m.hd, frontLen(m) / 2, frontLen(m) * 0.92, s.plinth + s.floorH, 1.5, P.white);
      for (const k of ms.slice(1)) {
        chimney(c.g, k.f, 0, k.eave + (k.top - k.eave) * 0.3, 0, 2.2, k.style);
        balcony(c.g, k.f, k.style.front ?? 0, k.hw, k.hd, frontLen(k) / 2, frontLen(k) * 0.8, s.plinth + s.floorH, 1.1, P.white);
      }
    },
  },
  {
    id: 'linshe',
    name: '林社（林启纪念馆）',
    at: [637.4, -2031.9],
    radius: 3,
    basis: '后孤山路 1 号、放鹤亭东面，临湖。两层歇山顶飞檐翘角；正立面三开间、四根通高圆柱划分，柱间中式格扇窗，两侧实墙开六边形小窗；墙面浅灰仿石材分缝；立于高大块石护坡台基上。OSM 轮廓 15.3×21.0 m（way 1466923707）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 2, floorH: 3.3, bay: 5.0, wall: [0.72, 0.72, 0.7], trim: tint(P.white, 0.95), win: WIN.none, plinth: 1.5, base: P.stone, overhang: 1.0, upturn: 0.6, curve: 0.38, seed: 0.34, ridge: true });
      const [m] = fromFootprint(c, { ...s, winFront: WIN.lattice }, c.toWater);
      colonnade(c, m, m.style.front ?? 0, 1.3, 3, { col: P.white, r: 0.26 });
      // 块石护坡台基
      fbox(c.g, m.f, 0, -c.found, 0, m.hw * 2 + 5, c.found + s.plinth * 0.6, m.hd * 2 + 5, ex(P.stone, KIND.stone));
    },
  },
  {
    id: 'baisu',
    name: '白苏二公祠',
    at: [718.5, -1872.1],
    radius: 3,
    basis: '清嘉庆三年（1798）建苏文忠公祠，1804 年增建白文公祠，1836 年合二为一，2005 年按原貌复建。杭州祠堂形制：黑瓦白墙、封火山墙；中厅单层三开间硬山双坡，红褐木隔扇窗；台门为歇山顶门楼，青石门套嵌「白苏二公祠」石匾。OSM 轮廓 12.8×9.1 m（way 830131767，对应中厅）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 4.0, bay: 4.2, roof: 'hard-gable', wall: P.white, win: WIN.lattice, plinth: 0.6, overhang: 0.6, upturn: 0.15, curve: 0.46, seed: 0.41 });
      const [m] = fromFootprint(c, s, c.toWater);
      const q = frontOf(m, m.style.front ?? 0, 7.5);
      const f = new Frame(q.x, c.y, q.z, q.rot);
      block(c.g, f, 2.6, 1.1, { ...s, roof: 'xieshan', floorH: 3.6, win: WIN.none, plinth: 0.4, overhang: 0.8, upturn: 0.5, curve: 0.38, ridge: true }, c.found);
      quad(c.g, [f.p(-1.0, 0.4, 1.12), f.p(1.0, 0.4, 1.12), f.p(1.0, 2.9, 1.12), f.p(-1.0, 2.9, 1.12)], f.d(0, 0, 1), ex(P.wood, KIND.glass, 0.2));
      const tx = Math.cos(q.rot);
      const tz = -Math.sin(q.rot);
      for (const sg of [1, -1]) wallLine(c, q.x + tx * sg * 2.9, q.z + tz * sg * 2.9, q.x + tx * sg * 8.5, q.z + tz * sg * 8.5, 2.6);
    },
  },
  {
    id: 'louwailou',
    name: '楼外楼（东楼）',
    at: [350.2, -1675.3],
    radius: 3,
    basis: '孤山路 30 号，1848 年洪瑞堂创，1926 年翻造扩建，今存主楼为 1980 年代重建。两层，白粉墙 + 深朱红梁柱，正面大面积落地玻璃窗，二层带寻杖栏杆的开敞阳台，入口为凸出的灰瓦双坡单檐门廊，大挑檐歇山飞檐。OSM 的「楼外楼」节点（343.2,-1675.7）落在本轮廓上；该节点周边 6 个无名称轮廓按楼外楼建筑群处理（归属为推定，调研 R4 把它与省博一带的 58.8×17 m 轮廓混同，此处不采信）。调研 R4（confidence high，轮廓归属 medium）。',
    build(c) {
      const s = louwailouStyle(0.83);
      const [m] = fromFootprint(c, s, [0, 1], WIN.strip);
      const front = m.style.front ?? 0;
      balcony(c.g, m.f, front, m.hw, m.hd, frontLen(m) / 2, frontLen(m) * 0.86, s.plinth + s.floorH, 1.3, P.redWood);
      gablePorch(c, m, s, 3.6, 4.8);
      colonnade(c, m, front, 1.2, 5, { col: P.redWood });
    },
  },
  {
    id: 'louwailou-west',
    name: '楼外楼（西楼）',
    at: [320.0, -1671.9],
    radius: 3,
    basis: '楼外楼建筑群西侧体量（OSM 27.6×39.4 m 的 L 形轮廓，分解为三个体块）。按楼外楼形制：两层、白粉墙、朱红梁柱、歇山大挑檐、临湖大玻璃与二层木栏阳台。调研 R4（confidence medium，轮廓归属为推定）。',
    build(c) {
      const s = louwailouStyle(0.29);
      const ms = fromFootprint(c, s, [0, 1], WIN.strip);
      for (const m of ms) {
        if (m.hw * m.hd < 20) continue;
        const front = m.style.front ?? 0;
        balcony(c.g, m.f, front, m.hw, m.hd, frontLen(m) / 2, frontLen(m) * 0.8, s.plinth + s.floorH, 1.2, P.redWood);
        colonnade(c, m, front, 1.1, Math.max(2, Math.round(frontLen(m) / 3.6)), { col: P.redWood });
      }
    },
  },
  {
    id: 'louwailou-north',
    name: '楼外楼（北侧楼）',
    at: [314.2, -1683.7],
    radius: 3,
    basis: '楼外楼建筑群北侧楼（OSM 24.7×12.8 m）。按楼外楼形制建模。调研 R4（confidence medium，轮廓归属为推定）。',
    build(c) {
      fromFootprint(c, louwailouStyle(0.41), [0, 1], WIN.strip);
    },
  },
  {
    id: 'louwailou-link',
    name: '楼外楼（连廊楼）',
    at: [329.1, -1686.9],
    radius: 3,
    basis: '楼外楼建筑群中部的连廊楼（OSM 28.0×12.7 m，分解为两个体块）。按两层白粉墙、朱红梁柱、歇山顶建模。调研 R4（confidence medium，轮廓归属为推定）。',
    build(c) {
      fromFootprint(c, louwailouStyle(0.53), [0, 1], WIN.strip);
    },
  },
  {
    id: 'louwailou-corridor',
    name: '楼外楼（灰瓦连廊）',
    at: [342.8, -1694.5],
    radius: 3,
    basis: '楼外楼建筑群中部的狭长条形连廊（OSM 34.4×4.8 m），按灰瓦双坡单檐连廊处理。调研 R4（confidence medium，轮廓归属为推定）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.4, bay: 3.2, roof: 'gable', wall: P.white, win: WIN.tall, plinth: 0.4, overhang: 0.5, upturn: 0, curve: 0.46, seed: 0.67 }), [0, 1]);
    },
  },
  {
    id: 'louwailou-yard',
    name: '楼外楼（附属院房）',
    at: [360.6, -1687.9],
    radius: 3,
    basis: '楼外楼建筑群东侧附属院房（OSM 18.6×19.4 m，分解为三个体块），按单层白粉墙、硬山顶的后勤用房处理。调研 R4（confidence medium，轮廓归属为推定）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.6, bay: 3.4, roof: 'hard-gable', wall: P.white, win: WIN.tall, plinth: 0.4, overhang: 0.5, upturn: 0.1, curve: 0.46, seed: 0.73 }), [0, 1]);
    },
  },
  {
    id: 'zhebo-main',
    name: '浙江省博物馆·文物陈列主楼',
    at: [717.6, -1817.7],
    radius: 3,
    basis: '孤山路 25 号，1993 年改扩建竣工。三层逐层退台，多重檐歇山式大屋顶 + 层层深红腰檐，翼角起翘；米白色方形瓷砖贴面墙身 + 深红梁柱包柱，平头矩形玻璃窗成水平长条带状；底层连续柱廊与中轴凸出门廊；中轴对称。OSM 轮廓 45.0×33.6 m（way 548331907，无名称）。调研 R4（confidence high）。',
    build(c) {
      const s = zheboStyle(0.77);
      const ms = tieredAt(c, c.frame, s, [{ w: 40, d: 24, h: 4.4 }, { w: 33, d: 18, h: 4.0 }, { w: 25, d: 12.5, h: 3.8, roof: 'xieshan' }], [0, 1], { skirt: 1.2 });
      const lo = ms[0];
      const front = lo.style.front ?? 0;
      colonnade(c, lo, front, 1.6, 9, { col: MUSEUM_RED, r: 0.3 });
      porch(c.g, lo.f, front, lo.hw, lo.hd, lo.style, frontLen(lo) / 2, 7, 2.4);
    },
  },
  {
    id: 'zhebo-huangbinhong',
    name: '浙江省博物馆·黄宾虹艺术馆',
    at: [658.1, -1791.6],
    radius: 3,
    basis: '馆区东部。三层中轴对称体量，浅米白横向细拼缝墙身 + 红褐竖柱，多重檐歇山屋顶与起翘飞檐，中轴平列方柱大门廊。OSM 轮廓 40.6×21.5 m（way 548331906，name:en=Huang Binhong Art Museum）。调研 R4（confidence high）。',
    build(c) {
      const s = zheboStyle(0.35);
      const b = c.blocks[0];
      const ms = tieredOn(c, 0, s, [{ w: b.hw * 2, d: b.hd * 2, h: 4.4 }, { w: b.hw * 2 - 6, d: b.hd * 2 - 5, h: 4.0 }, { w: b.hw * 2 - 12, d: b.hd * 2 - 9, h: 3.6, roof: 'xieshan' }], [0, 1], { skirt: 1.1 });
      const lo = ms[0];
      porch(c.g, lo.f, lo.style.front ?? 0, lo.hw, lo.hd, lo.style, frontLen(lo) / 2, 6, 2.2);
      if (c.blocks[1]) {
        const q = c.blocks[1];
        block(c.g, new Frame(q.cx, c.y, q.cz, q.rot), q.hw, q.hd, { ...s, storeys: 2, floorH: 4.0, front: faceToward(new Frame(q.cx, c.y, q.cz, q.rot), 0, 1) }, c.found);
      }
    },
  },
  {
    id: 'zhebo-changshuhong',
    name: '浙江省博物馆·常书鸿美术馆',
    at: [659.7, -1755.0],
    radius: 3,
    basis: '黄宾虹艺术馆之南。中国式多层歇山大屋顶、浅色横缝墙面、红褐柱、中轴门廊。OSM 轮廓 21.3×18.3 m（way 548331901，name:en=Chang Shuhong Gallery）。调研 R4（confidence high）。',
    build(c) {
      const s = zheboStyle(0.52);
      const b = c.blocks[0];
      const ms = tieredOn(c, 0, s, [{ w: b.hw * 2, d: b.hd * 2, h: 4.4 }, { w: b.hw * 2 - 5, d: b.hd * 2 - 5, h: 3.8, roof: 'xieshan' }], [0, 1], { skirt: 1.1 });
      const lo = ms[0];
      porch(c.g, lo.f, lo.style.front ?? 0, lo.hw, lo.hd, lo.style, frontLen(lo) / 2, 5, 2.0);
    },
  },
  {
    id: 'zhebo-qi',
    name: '浙江省博物馆·漆器馆',
    at: [682.6, -1755.2],
    radius: 3,
    basis: '馆区东部，2014 年开馆。仿传统中式坡屋顶、深灰瓦、翘角。OSM 轮廓 13.3×12.0 m（way 548331905，Lacquerware Gallery）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 4.4, bay: 3.3, wall: CREAM_TILE, trim: MUSEUM_RED, win: WIN.tall, plinth: 0.8, overhang: 1.3, upturn: 0.8, curve: 0.36, seed: 0.19, ridge: true, column: MUSEUM_RED });
      const [m] = fromFootprint(c, s, [0, 1]);
      colonnade(c, m, m.style.front ?? 0, 1.2, 3, { col: MUSEUM_RED });
    },
  },
  {
    id: 'zhebo-west',
    name: '浙江省博物馆·西侧馆舍',
    at: [609.7, -1769.9],
    radius: 3,
    basis: '主楼西侧馆舍，与主楼通过长廊相连（「园中馆、馆中园」）。按米白面砖、深红梁柱、两层歇山顶处理。OSM 轮廓 36.9×18.7 m（way 548331879，无名称）。调研 R4（confidence high）。',
    build(c) {
      const s = zheboStyle(0.61);
      const ms = tieredAt(c, c.frame, s, [{ w: 36.4, d: 18.7, h: 4.2 }, { w: 30, d: 13, h: 3.8, roof: 'xieshan' }], [0, 1], { skirt: 1.1 });
      colonnade(c, ms[0], ms[0].style.front ?? 0, 1.4, 7, { col: MUSEUM_RED, r: 0.28 });
    },
  },
  {
    id: 'wenlange',
    name: '文澜阁',
    at: [517.8, -1749.8],
    radius: 3,
    basis: '清乾隆四十八年（1783）建成，江南三阁中唯一幸存者，全国重点文物保护单位。面阔六间，重檐歇山式，共二层、中间加一夹层；翠绿琉璃瓦剪边正脊与檐口，墨绿色木格长窗排满二层，白粉封火山墙；建于 56 cm 台基上；阁前方池中置太湖石「仙人峰」。OSM 轮廓 24.9×12.9 m（way 548331877）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ wall: P.white, trim: P.tileGreen, win: WIN.latticeGreen, plinth: 0.56, base: P.stone, roof: 'xieshan', tile: P.tileDark, ridgeColor: P.tileGreen, overhang: 1.2, upturn: 0.7, curve: 0.38, seed: 0.44, ridge: true });
      const ms = tieredAt(c, c.frame, s, [{ w: 24.9, d: 12.9, h: 3.6 }, { w: 22.4, d: 10.4, h: 3.3, roof: 'xieshan' }], [0, 1], { skirt: 1.1 });
      const lo = ms[0];
      // 两侧白粉封火山墙
      for (const sg of [1, -1]) {
        fbox(c.g, lo.f, sg * (lo.hw - 0.18), lo.eave - 0.1, 0, 0.36, 4.2, lo.hd * 2, plainWall(P.white, 0, 3), false);
        fbox(c.g, lo.f, sg * (lo.hw - 0.18), lo.eave + 4.1, 0, 0.7, 0.2, lo.hd * 2 + 0.4, ex(P.tileDark, KIND.roof), true);
      }
      // 方池与仙人峰
      const q = frontOf(lo, lo.style.front ?? 0, 11);
      poolCurb(c, q.x, q.z, q.rot, 12, 7);
      rockPeak(c, q.x, q.z, 3.6, 0.37);
    },
  },
  {
    id: 'wenlange-taiyi',
    name: '文澜阁·太乙分清室',
    at: [545.1, -1758.7],
    radius: 3,
    basis: '文澜阁东侧的太乙分清室（OSM 20.0×13.3 m，name:en=Taiyifenqing Hall）。按文澜阁院落形制：单层、白粉墙、硬山顶处理。调研 R4（confidence medium）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.8, bay: 3.6, roof: 'hard-gable', wall: P.white, win: WIN.lattice, plinth: 0.5, overhang: 0.6, upturn: 0.15, curve: 0.46, seed: 0.31 }), [0, 1]);
    },
  },
  {
    id: 'wenlange-pingting',
    name: '文澜阁·平厅',
    at: [528.0, -1710.6],
    radius: 3,
    basis: '文澜阁院落北侧的平厅（OSM 20.5×11.0 m，name:en=Emperor\'s Lobby）。按文澜阁院落形制：单层、白粉墙、硬山顶处理。调研 R4（confidence medium）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.8, bay: 3.6, roof: 'hard-gable', wall: P.white, win: WIN.lattice, plinth: 0.5, overhang: 0.6, upturn: 0.15, curve: 0.46, seed: 0.27 }), [0, 1]);
    },
  },
  {
    id: 'huayanjingta',
    name: '西泠印社·华严经塔',
    at: [269.5, -1748.8],
    radius: 3,
    basis: '1924 年社员弘伞募建，十一级实心密檐式石塔，八角平面；通体石材（无陶瓦），各层石雕仿木出檐带微翘翼角，底层高台座，顶部多层相轮宝珠塔刹；坐于叠石假山与水池之间。OSM 轮廓 3.2×4.0 m（way 1131951380）。调研 R4（confidence high）。',
    build(c) {
      stonePagoda(c.g, c.frame, 0, 0, { tiers: 11, r0: 1.5, tierH: 0.55, baseH: 1.4, taper: 0.93 });
    },
  },
  {
    id: 'hansanlao',
    name: '西泠印社·汉三老石室',
    at: [247.9, -1731.7],
    radius: 3,
    basis: '1922 年建，全石仿木单层方室，四角攒尖顶带石宝顶，屋面为石雕瓦垄；正立面中央长方形门洞，两侧对称长方形石窗带竖直石棂，额枋刻「汉三老石室」石匾。OSM 轮廓 5.3×5.4 m（way 548331854）。调研 R4（confidence high）。',
    build(c) {
      const stone: RGB = [0.6, 0.58, 0.54];
      const s = jiangnan({ storeys: 1, floorH: 3.2, bay: 2.6, roof: 'pyramid', wall: stone, trim: tint(stone, 1.1), base: stone, tile: tint(stone, 0.9), ridgeColor: stone, win: WIN.none, plinth: 0.5, overhang: 0.55, upturn: 0.25, curve: 0.4, seed: 0.13 });
      const m = mass(c, s, 5.3, 5.4, 0, 0, 0, 0, [0, 1]);
      const f = m.f;
      const y0 = s.plinth;
      quad(c.g, [f.p(-0.8, y0, m.hd + 0.02), f.p(0.8, y0, m.hd + 0.02), f.p(0.8, y0 + 2.3, m.hd + 0.02), f.p(-0.8, y0 + 2.3, m.hd + 0.02)], f.d(0, 0, 1), ex([0.16, 0.15, 0.14], KIND.glass, 0.1));
      for (const sg of [1, -1]) quad(c.g, [f.p(sg * 1.35 - 0.45, y0 + 0.9, m.hd + 0.02), f.p(sg * 1.35 + 0.45, y0 + 0.9, m.hd + 0.02), f.p(sg * 1.35 + 0.45, y0 + 2.1, m.hd + 0.02), f.p(sg * 1.35 - 0.45, y0 + 2.1, m.hd + 0.02)], f.d(0, 0, 1), ex([0.3, 0.29, 0.27], KIND.glass));
    },
  },
  {
    id: 'guanlelou',
    name: '西泠印社·观乐楼',
    at: [252.7, -1746.0],
    radius: 3,
    basis: '1920 年初建，1957 年辟为吴昌硕纪念室。二层歇山阁楼式，底层白粉墙，二层深褐木构板壁与出挑木栏杆，青灰小青瓦。OSM 轮廓 15.8×8.3 m（way 548331848）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.4, bay: 3.2, wall: P.white, trim: WOOD_DARK, win: WIN.lattice, plinth: 0.6, base: P.stone, roof: 'xieshan', overhang: 1.0, upturn: 0.6, curve: 0.38, seed: 0.59, ridge: true });
      const b = c.blocks[0];
      const ms = tieredOn(c, 0, s, [{ w: b.hw * 2, d: b.hd * 2, h: 3.4 }, { w: b.hw * 2, d: b.hd * 2, h: 3.0, roof: 'xieshan', wall: WOOD_DARK }], [0, 1], { noSkirt: true });
      const up = ms[1];
      for (let k = 0; k < 4; k++) {
        const len = faceLen(k, up.hw, up.hd);
        balcony(c.g, up.f, k, up.hw, up.hd, len / 2, len, 0.05, 0.8, WOOD_DARK);
      }
    },
  },
  {
    id: 'sizhaoge',
    name: '西泠印社·四照阁',
    at: [285.3, -1720.2],
    radius: 3,
    basis: '1914 年重建于凉堂之上。单层对称歇山顶敞亭，朱红木构隔扇长窗阵列，檐下黑底金字「四照阁」匾；门前为白粉墙裙与块石矮台基。OSM 轮廓 9.3×8.5 m（way 1131951375）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.6, bay: 2.3, wall: WOOD_RED, trim: tint(WOOD_RED, 1.15), win: WIN.lattice, plinth: 0.6, base: P.stone, overhang: 1.1, upturn: 0.7, curve: 0.36, seed: 0.47, ridge: true, column: WOOD_RED });
      const [m] = fromFootprint(c, s, [0, 1]);
      colonnade(c, m, m.style.front ?? 0, 1.0, 3, { rail: true, col: WOOD_RED });
    },
  },
  {
    id: 'baoyinshanfang',
    name: '西泠印社·宝印山房',
    at: [291.7, -1706.4],
    radius: 3,
    basis: '前山建筑群之一，单层红褐木构敞轩，临水块石驳岸台基与石栏板，柱间美人靠，檐下雕花挂落。OSM 轮廓 5.8×11.7 m（way 1131951381）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.4, bay: 2.9, wall: P.white, trim: WOOD_DARK, win: WIN.none, plinth: 0.7, base: P.stone, overhang: 1.0, upturn: 0.6, curve: 0.38, seed: 0.43, ridge: true, column: WOOD_DARK });
      const [m] = fromFootprint(c, { ...s, winFront: WIN.arcade }, c.toWater);
      colonnade(c, m, m.style.front ?? 0, 0.9, 3, { rail: true, col: WOOD_DARK });
    },
  },
  {
    id: 'shanchuan',
    name: '西泠印社·山川雨露图书室',
    at: [267.8, -1700.3],
    radius: 3,
    basis: '1912 年建，初创时期建筑之一。单层长条形敞轩，红褐木柱外廊、连续竖长条格扇门窗、几何卷草纹木挂落、下部美人靠栏杆。OSM 轮廓 13.3×6.9 m（way 1131951376）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.4, bay: 2.8, wall: P.white, trim: WOOD_DARK, win: WIN.lattice, plinth: 0.6, base: P.stone, overhang: 1.0, upturn: 0.6, curve: 0.38, seed: 0.51, ridge: true, column: WOOD_DARK });
      const [m] = fromFootprint(c, s, [0, 1]);
      colonnade(c, m, m.style.front ?? 0, 1.0, 4, { rail: true, col: WOOD_DARK });
    },
  },
  {
    id: 'baitang',
    name: '西泠印社·柏堂',
    at: [281.9, -1675.8],
    radius: 3,
    basis: '清光绪二年（1876）重建，山前建筑群主堂，悬吴昌硕篆书「西泠印社」匾。按单层歇山顶、白粉墙、红褐木隔扇处理。OSM 轮廓 12.1×8.2 m（way 1131951382）。调研 R4（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 4.0, bay: 3.6, wall: P.white, trim: WOOD_DARK, win: WIN.lattice, plinth: 0.7, base: P.stone, overhang: 1.1, upturn: 0.65, curve: 0.38, seed: 0.39, ridge: true, column: WOOD_DARK });
      const [m] = fromFootprint(c, s, [0, 1]);
      colonnade(c, m, m.style.front ?? 0, 1.1, 3, { col: WOOD_DARK });
    },
  },
  {
    id: 'zhuge',
    name: '西泠印社·竹阁',
    at: [266.6, -1663.9],
    radius: 3,
    basis: '西泠印社园林景观节点建筑（OSM 17.4×10.8 m，way 1131951385）。按印社江南园林基调：单层歇山顶、白粉墙、红褐木构处理。调研 R4（confidence medium）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.4, bay: 3.0, wall: P.white, trim: WOOD_DARK, win: WIN.lattice, plinth: 0.5, overhang: 0.9, upturn: 0.55, curve: 0.38, seed: 0.33, ridge: true }), [0, 1]);
    },
  },
  {
    id: 'yinren-shulang',
    name: '西泠印社·印人书廊',
    at: [292.7, -1669.0],
    radius: 3,
    basis: '沿石径依山散落的书廊（OSM 7.9×32.0 m 的长条形轮廓，way 1131951384）。按单层白粉墙、灰瓦双坡顶的长廊处理。调研 R4（confidence medium）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.2, bay: 3.0, roof: 'gable', wall: P.white, win: WIN.tall, plinth: 0.4, overhang: 0.5, upturn: 0, curve: 0.46, seed: 0.45 }), [0, 1]);
    },
  },
  {
    id: 'yinxue',
    name: '中国印学博物馆',
    at: [221.1, -1786.0],
    radius: 3,
    basis: '西泠桥畔，原杜月笙旧居「杜庄」，1999 年改建为中国印学博物馆。砖木结构两层楼房，中西结合、中式屋顶、木质门窗、雕饰精细；原宅拆除重建，保持飞檐翘角风格。外部立面照片未取到，按西泠印社体系（黑瓦白墙、红褐木构、飞檐翘角）处理。OSM 轮廓 17.2×15.9 m。调研 R4（confidence medium）。',
    build(c) {
      const s = jiangnan({ storeys: 2, floorH: 3.8, bay: 3.6, wall: P.white, trim: P.redWood, win: WIN.lattice, plinth: 0.7, base: P.stone, overhang: 1.1, upturn: 0.7, curve: 0.38, seed: 0.71, ridge: true, column: P.redWood });
      const [m] = fromFootprint(c, s, c.toWater);
      colonnade(c, m, m.style.front ?? 0, 1.2, 4, { col: P.redWood });
    },
  },
  {
    id: 'fangheting',
    name: '放鹤亭',
    at: [610, -2024],
    take: false,
    rot: 0,
    basis: '孤山北麓，现存为 1915 年重建：四角双重飞檐的重檐歇山顶式亭阁，石柱木构，四面开敞无墙；亭内立康熙御书《舞鹤赋》刻石；抬高石砌台基与网格式矮护栏。OSM 无数据；据「林社在放鹤亭东面」「与林和靖墓相邻」推定在林社（637,-2032）以西、林和靖墓（592.6,-2011.6）东北侧。调研 R4（confidence high，位置为推定）。',
    build(c) {
      const f = c.frame;
      const hs = 2.5 * Math.SQRT1_2;
      openPavilion(c.g, f, { sides: 4, r: 2.5, colH: 3.6, rise: 1.7, baseH: 0.9, col: P.stone, rail: true, upturn: 0.9, overhang: 1.1, rot: sqRot(f), found: 3 });
      eaveSkirt(c.g, f, hs, hs, 0.9 + 3.6 - 1.0, 0.7, 1.6, 0.9, 0.36, P.tileDark, tint(P.tileDark, 1.3));
      const g = new Geo({ color: 3, aGlow: 1 });
      stele(g, 0, 0.9, 0, 2.2);
      appendKit(c, g, place(f.cx, c.y, f.cz, 0));
    },
  },
  {
    id: 'mucaiting',
    name: '慕才亭与苏小小墓',
    at: [116.7, -1844.8],
    take: false,
    rot: 0,
    basis: '西泠桥畔。2004 年重建：六根灰色方石柱支撑的六角攒尖顶石亭，柱间横楣悬「慕才亭」木匾，顶部宝顶，檐角大弧度高翘；亭心为条石基座上覆土黄色半球形墓包，正前立石碑。OSM 为 3.3×3.7 m 的六边形轮廓（way 1466919304，未进入烘焙建筑数据）。调研 R4（confidence high）。',
    build(c) {
      const f = c.frame;
      openPavilion(c.g, f, { sides: 6, r: 1.9, colH: 2.6, rise: 1.8, baseH: 0.5, col: [0.55, 0.55, 0.53], rail: true, upturn: 0.7, overhang: 0.8, found: 3, finial: 0.9 });
      const g = new Geo({ color: 3, aGlow: 1 });
      sphere(g, 0, 0.5 - 0.3, 0, 1.25, [0.62, 0.5, 0.33], 0, 10, 6);
      stele(g, 0, 0.5, 1.3, 1.3);
      appendKit(c, g, place(f.cx, c.y, f.cz, 0));
    },
  },
  {
    id: 'qiujin-mu',
    name: '秋瑾墓',
    at: [170, -1802],
    take: false,
    rot: 0,
    basis: '西泠桥南堍、坐东朝西，1981 年在今址重建。墓茔用花岗石砌筑，呈方座状，高 1.75 m，正面嵌大理石刻孙中山题「巾帼英雄」，背面嵌《鉴湖女侠秋君墓表》原石；基座上为汉白玉秋瑾立像，高 2.7 m。OSM 无数据；按西泠桥孤山侧桥堍（155.4,-1812.5）东南侧推定。调研 R4（confidence medium，位置为推定）。',
    build(c) {
      const f = c.frame;
      const stone = ex([0.6, 0.59, 0.56], KIND.stone);
      const marble = ex([0.9, 0.9, 0.88], KIND.stone);
      fbox(c.g, f, 0, -2, 0, 5.2, 2.3, 5.2, stone);
      fbox(c.g, f, 0, 0.3, 0, 3.0, 1.45, 3.0, stone, true);
      fbox(c.g, f, 0, 1.75, 0, 0.7, 2.7, 0.55, marble, true);
      // 正面（朝西）嵌「巾帼英雄」石刻
      quad(c.g, [f.p(-1.52, 0.5, -0.9), f.p(-1.52, 0.5, 0.9), f.p(-1.52, 1.6, 0.9), f.p(-1.52, 1.6, -0.9)], f.d(-1, 0, 0), ex([0.82, 0.82, 0.8], KIND.stone));
    },
  },
  {
    id: 'fengyuting',
    name: '风雨亭',
    at: [160, -1792],
    take: false,
    rot: Math.PI / 2,
    basis: '1912 年于秋瑾原墓址建风雨亭（取「秋风秋雨愁煞人」意），现存为 1980 年后重建。形制两说：六角攒尖敞亭与长条多开间敞轩；OSM 的 12.2×7.6 m 长方形轮廓更接近后者，按长条敞轩（卷棚/双坡深灰筒瓦顶、红褐木柱、柱间通长美人靠）建模。OSM 中名为风雨亭的 way(975870002) 实落在岳庙一带，距历史风雨亭约 240 m，属位置偏差，不采信其坐标。调研 R4（confidence medium，位置为推定）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.3, bay: 3.3, wall: P.white, win: WIN.none, plinth: 0.7, base: P.stone, roof: 'gable', overhang: 0.9, upturn: 0, curve: 0.46, seed: 0.23 });
      const m = mass(c, { ...s, winFront: WIN.arcade }, 10.5, 5.6, 0, 0, 0, 0, [-1, 0]);
      colonnade(c, m, m.style.front ?? 0, 0.9, 3, { rail: true, col: WOOD_DARK });
    },
  },
  {
    id: 'sizhaoting',
    name: '四照亭',
    at: [565.0, -1862.5],
    take: false,
    rot: 0,
    basis: '孤山之巅，清雍正七年（1729）李卫始建，1956 年按原样重建。单檐四角攒尖顶方形敞亭，四边有女墙栏，石制须弥座台基仍为清代遗物。OSM 仅有节点（building=pavilion，roof:colour=brown）。调研 R4（confidence medium）。',
    build(c) {
      const f = c.frame;
      openPavilion(c.g, f, { sides: 4, r: 2.3, colH: 3.2, rise: 2.1, baseH: 1.1, col: WOOD_RED, rail: true, upturn: 0.7, overhang: 0.9, tile: TILE_BROWN, rot: sqRot(f), found: 3 });
    },
  },
];
// ── 北山街西段（调研 R1）用到的辅助 ──

const HOTEL_BRICK: RGB = [0.5, 0.26, 0.2];
const HOTEL_WHITE: RGB = [0.88, 0.87, 0.83];
const HOTEL_TILE: RGB = [0.2, 0.21, 0.23];
const STONE_HALL: RGB = [0.62, 0.61, 0.58];
const OCHRE_RED: RGB = [0.6, 0.29, 0.21];
const VILLA_STONE: RGB = [0.8, 0.74, 0.6];
const VILLA_TILE: RGB = [0.15, 0.19, 0.26];
const STUCCO_LIGHT: RGB = [0.76, 0.75, 0.72];
const GLASS_DARK: RGB = [0.2, 0.23, 0.26];

/** 岳王庙院落坐标系：原点在院落多边形重心，局部 x 轴指向东偏南、局部 z 轴指向南偏西（庙门方向）。 */
const YUE = { ox: -255, oz: -1887, rot: (-16 * Math.PI) / 180 };
const yueAt = (lx: number, lz: number): [number, number] => [YUE.ox + lx * Math.cos(YUE.rot) + lz * Math.sin(YUE.rot), YUE.oz - lx * Math.sin(YUE.rot) + lz * Math.cos(YUE.rot)];
const YUE_FRONT: [number, number] = [Math.sin(YUE.rot), Math.cos(YUE.rot)];

/** 在世界坐标 (x, z) 处按地面标高放一个矩形体块；rot 为 Frame 转角（局部 x 轴 = (cos rot, -sin rot)）。 */
function massAt(c: SpecCtx, x: number, z: number, rot: number, w: number, d: number, s: BlockStyle, o: { y?: number; found?: number; toward?: [number, number]; winFront?: number } = {}): Mass {
  const f = new Frame(x, o.y ?? c.ground(x, z), z, rot);
  const st: BlockStyle = { ...s };
  if (o.toward) st.front = faceToward(f, o.toward[0], o.toward[1]);
  if (o.winFront !== undefined) st.winFront = o.winFront;
  const r = block(c.g, f, w / 2, d / 2, st, o.found ?? 6);
  return { f, hw: w / 2, hd: d / 2, eave: r.eave, top: r.top, style: st };
}

/** 按轮廓分解出的体块逐块建模（每块取各自位置的地面标高）；auxStoreys 给定时附属块降为该层数。 */
function blocksAt(c: SpecCtx, s: BlockStyle, toward: [number, number], auxStoreys?: number): Mass[] {
  return c.blocks.map((b, i) => {
    const st: BlockStyle = { ...s, seed: s.seed + i * 0.173 };
    if (i > 0 && auxStoreys !== undefined) st.storeys = auxStoreys;
    return massAt(c, b.cx, b.cz, b.rot, b.hw * 2, b.hd * 2, st, { found: c.found, toward });
  });
}

/** 轮廓分解出的第 i 个体块的坐标系（不建体块），toward 决定正面。 */
function blockOf(c: SpecCtx, i: number, toward: [number, number]): Mass {
  const b = c.blocks[i];
  const f = new Frame(b.cx, c.y, b.cz, b.rot);
  return { f, hw: b.hw, hd: b.hd, eave: 0, top: 0, style: { ...villa(), front: faceToward(f, toward[0], toward[1]) } };
}

/** 立面外的石台（与台基同高），供檐廊柱列与台阶落地。 */
function deckOn(c: SpecCtx, m: Mass, face: number, depth: number, extra = 0.5): void {
  const len = faceLen(face, m.hw, m.hd);
  const [lx, lz] = facePoint(face, m.hw, m.hd, len / 2, depth / 2);
  const alongX = face % 2 === 0;
  fbox(c.g, m.f, lx, -4, lz, alongX ? len + extra * 2 : depth, m.style.plinth + 4, alongX ? depth : len + extra * 2, ex(m.style.base, KIND.stone));
}

/** 在立面外 dist 米处起 n 级石台阶（自台基面向外下行）。 */
function stepsAt(c: SpecCtx, m: Mass, face: number, dist: number, w: number, n: number, at?: number): void {
  const q = frontOf(m, face, dist, at);
  const f = new Frame(q.x, m.f.y + m.style.plinth + 0.12, q.z, q.rot);
  const e = ex(P.stone, KIND.stone);
  for (let i = 0; i < n; i++) fbox(c.g, f, 0, -(i + 1) * 0.17 - 1.4, (i + 0.5) * 0.32, w, 1.4, 0.32, e);
}

/** 圆形漏窗：贴在体块某个立面上的石框 + 深色圆盘。 */
function roundWindow(c: SpecCtx, m: Mass, face: number, at: number, y: number, r: number): void {
  const q = frontOf(m, face, 0.06, at);
  const [dx, dz] = faceDir(face);
  const out = m.f.d(dx, 0, dz);
  const side = m.f.d(-dz, 0, dx);
  const n = 16;
  const disc = (rad: number, off: number, e: Extras): void => {
    const cx = q.x + out[0] * off;
    const cz = q.z + out[2] * off;
    const cy = m.f.y + y;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      tri(c.g, [[cx, cy, cz], [cx + side[0] * Math.cos(a0) * rad, cy + Math.sin(a0) * rad, cz + side[2] * Math.cos(a0) * rad], [cx + side[0] * Math.cos(a1) * rad, cy + Math.sin(a1) * rad, cz + side[2] * Math.cos(a1) * rad]], out, e);
    }
  };
  disc(r + 0.2, 0, ex(tint(P.stone, 1.15), KIND.stone));
  disc(r, 0.03, ex([0.15, 0.14, 0.13], KIND.glass));
}

/** 院墙上的方形漏窗：沿墙段等距贴深色花格方片（两面）。 */
function wallWindows(c: SpecCtx, x0: number, z0: number, x1: number, z1: number, n: number, y: number, s = 0.9, base = c.y): void {
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len < 2 || n < 1) return;
  const f = new Frame((x0 + x1) / 2, base, (z0 + z1) / 2, Math.atan2(-(z1 - z0), x1 - x0));
  const e = ex([0.14, 0.2, 0.17], KIND.glass);
  for (let i = 0; i < n; i++) {
    const x = -len / 2 + ((i + 1) * len) / (n + 1);
    for (const sg of [1, -1]) quad(c.g, [f.p(x - s / 2, y, sg * 0.23), f.p(x + s / 2, y, sg * 0.23), f.p(x + s / 2, y + s, sg * 0.23), f.p(x - s / 2, y + s, sg * 0.23)], f.d(0, 0, sg), e);
  }
}

/** 方池：条石池沿 + 池水面。 */
function pond(c: SpecCtx, x: number, z: number, rot: number, w: number, d: number): void {
  poolCurb(c, x, z, rot, w, d, 0.45);
  const f = new Frame(x, c.ground(x, z), z, rot);
  quad(c.g, [f.p(-w / 2 + 0.2, 0.22, -d / 2 + 0.2), f.p(-w / 2 + 0.2, 0.22, d / 2 - 0.2), f.p(w / 2 - 0.2, 0.22, d / 2 - 0.2), f.p(w / 2 - 0.2, 0.22, -d / 2 + 0.2)], [0, 1, 0], ex([0.07, 0.13, 0.13], KIND.glass));
}

/** 单孔石拱桥：拱起的桥面与两侧栏板。局部 x 为桥长方向。 */
function archBridge(c: SpecCtx, x: number, z: number, rot: number, len: number, w: number, rise: number): void {
  const f = new Frame(x, c.ground(x, z), z, rot);
  const e = ex(P.white, KIND.stone);
  const n = 8;
  for (let i = 0; i < n; i++) {
    const t0 = i / n;
    const t1 = (i + 1) / n;
    const x0 = (t0 - 0.5) * len;
    const x1 = (t1 - 0.5) * len;
    const y0 = Math.sin(t0 * Math.PI) * rise;
    const y1 = Math.sin(t1 * Math.PI) * rise;
    quad(c.g, [f.p(x0, y0 + 0.4, -w / 2), f.p(x1, y1 + 0.4, -w / 2), f.p(x1, y1 + 0.4, w / 2), f.p(x0, y0 + 0.4, w / 2)], [0, 1, 0], e);
    for (const sg of [1, -1]) {
      quad(c.g, [f.p(x0, y0 - 0.3, sg * w / 2), f.p(x1, y1 - 0.3, sg * w / 2), f.p(x1, y1 + 0.95, sg * w / 2), f.p(x0, y0 + 0.95, sg * w / 2)], f.d(0, 0, sg), e);
      quad(c.g, [f.p(x0, y0 - 0.3, sg * (w / 2 - 0.12)), f.p(x1, y1 - 0.3, sg * (w / 2 - 0.12)), f.p(x1, y1 + 0.95, sg * (w / 2 - 0.12)), f.p(x0, y0 + 0.95, sg * (w / 2 - 0.12))], f.d(0, 0, -sg), e);
    }
  }
}

/** 中西结合的门楼：白粉墙门柱 + 铁艺双开门 + 石额 + 重檐小瓦顶。局部 +z 朝外。 */
function tileGate(c: SpecCtx, x: number, z: number, rot: number, w = 3.2, h = 3.4): void {
  const y = c.ground(x, z);
  const f = new Frame(x, y, z, rot);
  const wall = plainWall(P.white);
  const pw = 0.8;
  for (const sg of [1, -1]) fbox(c.g, f, sg * (w / 2 + pw / 2), -2, 0, pw, h + 2, 0.9, wall);
  fbox(c.g, f, 0, h - 0.7, 0, w + pw * 2, 0.7, 0.9, wall);
  for (const sg of [1, -1]) quad(c.g, [f.p(-w / 2, 0, sg * 0.12), f.p(w / 2, 0, sg * 0.12), f.p(w / 2, h - 0.7, sg * 0.12), f.p(-w / 2, h - 0.7, sg * 0.12)], f.d(0, 0, sg), ex(P.iron, KIND.glass, 0.2));
  fbox(c.g, f, 0, h - 0.52, 0.47, w * 0.6, 0.36, 0.06, ex([0.74, 0.72, 0.66], KIND.stone));
  const s = jiangnan({ storeys: 1, floorH: 0.5, bay: 3, wall: P.white, trim: P.white, base: P.white, roof: 'xieshan', tile: P.tileDark, rise: 0.9, overhang: 0.9, upturn: 0.7, curve: 0.36, win: WIN.none, plinth: h, seed: 0.5, ridge: true });
  block(c.g, new Frame(x, y, z, rot), w / 2 + pw + 0.2, 1.1, s, 0);
  block(c.g, new Frame(x, y + h + 1.25, z, rot), w / 2 + 0.2, 0.8, { ...s, plinth: 0, rise: 0.8 }, 0);
}

/** 落客车廊：石台 + 白色列柱 + 平顶檐口 + 宽台阶。局部 +z 朝外。 */
function porteCochere(c: SpecCtx, f: Frame, w: number, d: number, colH: number, n: number, steps: number): void {
  const e = ex(HOTEL_WHITE, KIND.trim);
  const st = ex(P.stone, KIND.stone);
  fbox(c.g, f, 0, -4, 0, w, 4.6, d, st);
  for (let i = 0; i <= n; i++) {
    const p = f.p(-w / 2 + 0.9 + (i / n) * (w - 1.8), 0, d / 2 - 0.9);
    c.g.prism(p[0], f.y + 0.6, p[2], 0.46, 0.42, f.y + 0.6 + colH, 10, 0, e, false);
  }
  fbox(c.g, f, 0, 0.6 + colH, 0, w + 1.0, 0.5, d + 1.0, e, true);
  fbox(c.g, f, 0, 1.1 + colH, 0, w + 1.6, 0.45, d + 1.6, e, true);
  for (let i = 0; i < steps; i++) fbox(c.g, f, 0, -4, d / 2 + 0.2 + i * 0.36, w * 0.82, 4.6 - (i + 1) * 0.21, 0.36, st);
}

/** 墓冢：石砌护圈 + 覆草封土。 */
function mound(c: SpecCtx, x: number, z: number, r: number): void {
  const y = c.ground(x, z);
  c.g.prism(x, y - 2, z, r + 0.45, r + 0.45, y + 0.85, 20, 0, ex(P.stone, KIND.stone), true);
  const g = new Geo({ color: 3, aGlow: 1 });
  sphere(g, 0, 0, 0, r, [0.2, 0.34, 0.16], 0, 16, 6);
  appendKit(c, g, place(x, y + 0.85 - r * 0.5, z, 0));
}

/** 西湖山庄新中式：米黄干挂石材 + 深青灰筒瓦 + 微翘檐。 */
function shanzhuangStyle(seed: number, storeys = 2): BlockStyle {
  return villa({ storeys, floorH: 3.6, bay: 3.6, wall: VILLA_STONE, trim: tint(VILLA_STONE, 1.1), base: P.stone, roof: 'hip', tile: VILLA_TILE, rise: 0, overhang: 0.9, upturn: 0.4, curve: 0.42, win: WIN.tall, plinth: 1.0, seed, cornice: false, ridge: true });
}

// ── 北山街西段（调研 R1）第二批用到的辅助 ──

const YUE_X: [number, number] = [Math.cos(YUE.rot), -Math.sin(YUE.rot)];

/** 重檐歇山门廊：条石台基 + 两根粗石方柱 + 额枋 + 下檐 + 上层小歇山顶 + 多级石阶。局部 +z 朝外，yTop 为台基面标高。 */
function doubleEavePorch(c: SpecCtx, x: number, z: number, rot: number, w: number, d: number, yTop: number, colH: number): void {
  const f = new Frame(x, yTop, z, rot);
  const st = ex(P.stone, KIND.stone);
  fbox(c.g, f, 0, -7, 0, w, 7, d, st);
  const colE = ex(VILLA_STONE, KIND.stone);
  for (const sg of [1, -1]) fbox(c.g, f, sg * (w / 2 - 0.8), 0, d / 2 - 0.8, 1.2, colH, 1.2, colE);
  fbox(c.g, f, 0, colH, d / 2 - 0.8, w, 0.75, 1.1, ex(tint(VILLA_STONE, 0.88), KIND.trim), true);
  const yE = colH + 0.75;
  eaveSkirt(c.g, f, w / 2, d / 2, yE, 1.0, 1.5, 0.5, 0.4, VILLA_TILE, tint(VILLA_STONE, 1.06));
  const up = { ...shanzhuangStyle(0.41, 1), roof: 'xieshan' as RoofKind, floorH: 1.7, plinth: 0, win: WIN.lattice, rise: 1.9, overhang: 1.3, upturn: 0.5, curve: 0.4 };
  block(c.g, new Frame(x, yTop + yE + 0.2, z, rot), w / 2 - 0.9, d / 2 - 0.9, up, 0);
  const out = f.d(0, 0, 1);
  const gy = c.ground(x + out[0] * (d / 2 + 3), z + out[2] * (d / 2 + 3));
  const n = Math.max(3, Math.min(16, Math.round((yTop - gy) / 0.19)));
  for (let i = 0; i < n; i++) fbox(c.g, f, 0, -7, d / 2 + 0.2 + i * 0.36, w * 0.8, 7 - (i + 1) * 0.19, 0.36, st);
}

/** 木构园门：深褐木柱梁架 + 黑底金字匾 + 双开木门 + 抱鼓石 + 双坡小青瓦顶。局部 +z 朝外。 */
function woodGate(c: SpecCtx, x: number, z: number, rot: number, w = 3.0, h = 3.7): void {
  const y = c.ground(x, z);
  const f = new Frame(x, y, z, rot);
  const post = ex(WOOD_DARK, KIND.trim);
  const stone = ex(P.stone, KIND.stone);
  const n = 12;
  for (const sg of [1, -1]) {
    const cx = sg * (w / 2 + 0.22);
    fbox(c.g, f, cx, -2, 0, 0.44, h + 2, 0.44, post);
    fbox(c.g, f, cx, -1.5, 0.55, 0.36, 1.9, 0.9, stone);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      for (const side of [1, -1]) {
        tri(c.g, [f.p(cx + side * 0.2, 1.0, 0.55), f.p(cx + side * 0.2, 1.0 + Math.sin(a0) * 0.46, 0.55 + Math.cos(a0) * 0.46), f.p(cx + side * 0.2, 1.0 + Math.sin(a1) * 0.46, 0.55 + Math.cos(a1) * 0.46)], f.d(side, 0, 0), stone);
      }
    }
  }
  fbox(c.g, f, 0, h - 0.55, 0, w + 1.3, 0.55, 0.5, post, true);
  fbox(c.g, f, 0, h - 1.3, 0.3, 2.2, 0.78, 0.1, ex([0.06, 0.06, 0.06], KIND.glass));
  fbox(c.g, f, 0, h - 1.12, 0.36, 1.8, 0.4, 0.04, ex([0.85, 0.66, 0.25], KIND.trim, 0.35));
  for (const sg of [1, -1]) quad(c.g, [f.p(sg * 0.05, 0, 0.1), f.p(sg * (w / 2), 0, 0.1), f.p(sg * (w / 2), h - 0.55, 0.1), f.p(sg * 0.05, h - 0.55, 0.1)], f.d(0, 0, 1), ex([0.22, 0.13, 0.09], KIND.trim));
  const s = jiangnan({ storeys: 1, floorH: 0.5, bay: 3, roof: 'gable', wall: WOOD_DARK, trim: WOOD_DARK, base: WOOD_DARK, tile: P.tileDark, win: WIN.none, plinth: 0, overhang: 1.0, upturn: 0.3, curve: 0.4, ridge: true, seed: 0.5 });
  block(c.g, new Frame(x, y + h, z, rot), w / 2 + 1.0, 1.0, s, 0);
}

/** 带顶青铜香炉：石座 + 铜炉身 + 四柱 + 攒尖小顶。 */
function incenseBurner(c: SpecCtx, x: number, z: number, rot: number, y: number): void {
  const f = new Frame(x, y, z, rot);
  const br = ex([0.2, 0.26, 0.2], KIND.trim);
  fbox(c.g, f, 0, -1.5, 0, 2.6, 1.9, 2.6, ex(P.stone, KIND.stone));
  c.g.prism(x, y + 0.4, z, 0.75, 0.95, y + 1.35, 8, 0, br, true);
  c.g.prism(x, y + 1.35, z, 0.95, 0.8, y + 1.6, 8, 0, br, true);
  for (const sx of [1, -1]) for (const sz of [1, -1]) c.g.prism(x + sx * 0.8, y + 1.6, z + sz * 0.8, 0.07, 0.07, y + 2.7, 5, 0, br, false);
  const s = jiangnan({ storeys: 1, floorH: 0.3, bay: 2, roof: 'pyramid', wall: [0.2, 0.26, 0.2], trim: [0.2, 0.26, 0.2], base: [0.2, 0.26, 0.2], tile: [0.17, 0.2, 0.19], ridgeColor: [0.2, 0.26, 0.2], win: WIN.none, plinth: 0, overhang: 0.5, upturn: 0.45, curve: 0.38, seed: 0.3 });
  block(c.g, new Frame(x, y + 2.7, z, rot), 1.25, 1.25, s, 0);
}

/** 石狮：石座 + 蹲坐狮身（球体近似），头朝局部 +z。 */
function stoneLion(c: SpecCtx, x: number, z: number, rot: number, y: number): void {
  const f = new Frame(x, y, z, rot);
  fbox(c.g, f, 0, -1.5, 0, 1.2, 2.4, 1.9, ex(P.stone, KIND.stone));
  const g = new Geo({ color: 3, aGlow: 1 });
  sphere(g, 0, 1.45, -0.1, 0.62, C.stoneLight, 0, 8, 5);
  sphere(g, 0, 2.2, 0.35, 0.4, C.stoneLight, 0, 8, 5);
  appendKit(c, g, place(x, y, z, rot), KIND.stone);
}

// ── 北山街西段（调研 R1）──
const R1: NamedSpec[] = [
  {
    id: 'xianggelila',
    name: '杭州香格里拉饭店（原杭州饭店）',
    at: [-57.2, -1916.8],
    radius: 3,
    basis: '北山街78号。1956年建（原凤林寺、蝶来饭店旧址），50年代民族传统「宫殿式大屋顶」：中轴对称红白主体，中央高起为歇山大屋顶、檐角飞翘、深灰瓦；两翼平顶带仿古挑檐与白色镂空女儿墙，红砖墙配白色窗套与外廊阳台；底层宽大白色列柱落客车廊、多级石阶与白色卷云纹栏杆。OSM 单轮廓 92×259 m 是多翼加坡地院落的整体包络：临湖一线为 16×175 m 的主楼长条，其后与西侧为依山退台的附属楼群。调研 R1（confidence high）。',
    build(c) {
      const R = (5 * Math.PI) / 180;
      const OX = -17.0;
      const OZ = -1924.5;
      const wx = (lx: number, lz: number): number => OX + lx * Math.cos(R) + lz * Math.sin(R);
      const wz = (lx: number, lz: number): number => OZ - lx * Math.sin(R) + lz * Math.cos(R);
      const south: [number, number] = [Math.sin(R), Math.cos(R)];
      const Y0 = 16.0;
      const wing = villa({ storeys: 5, floorH: 3.5, bay: 3.6, wall: HOTEL_BRICK, trim: HOTEL_WHITE, base: P.stone, roof: 'flat', parapet: 1.1, win: WIN.tall, plinth: 0.8, seed: 0.31, cornice: true });
      for (const [lx, w, seed] of [[-55.6, 63.3, 0.33], [44.7, 85.3, 0.37]] as [number, number, number][]) {
        const m = massAt(c, wx(lx, 0), wz(lx, 0), R, w, 16, { ...wing, seed }, { y: Y0, toward: south });
        const front = m.style.front ?? 2;
        const len = frontLen(m);
        for (let k = 1; k < 5; k++) balcony(c.g, m.f, front, m.hw, m.hd, len / 2, len - 3, m.style.plinth + k * m.style.floorH, 1.15, HOTEL_WHITE);
      }
      // 中央主楼：下部红砖五层，顶部白色一层 + 歇山大屋顶
      const mainStyle = villa({ storeys: 6, floorH: 3.6, bay: 3.6, wall: HOTEL_BRICK, trim: HOTEL_WHITE, base: P.stone, roof: 'xieshan', tile: HOTEL_TILE, rise: 5.0, overhang: 1.8, upturn: 1.0, curve: 0.36, win: WIN.tall, plinth: 1.0, seed: 0.41, ridge: true });
      const lo = massAt(c, wx(-11, 0), wz(-11, 0), R, 26, 16, { ...mainStyle, storeys: 5, roof: 'none', rise: 0 }, { y: Y0, toward: south });
      massAt(c, wx(-11, 0), wz(-11, 0), R, 26, 16, { ...mainStyle, storeys: 1, floorH: 3.8, plinth: 0, wall: HOTEL_WHITE }, { y: Y0 + lo.eave, toward: south, found: 0 });
      // 落客车廊
      porteCochere(c, new Frame(wx(-11, 12.6), Y0 - 0.2, wz(-11, 12.6), R), 24, 9, 5.0, 5, 10);
      // 山体侧附属楼
      massAt(c, wx(-10.7, -21.4), wz(-10.7, -21.4), R, 23.6, 27, { ...wing, seed: 0.43 }, { toward: south });
      massAt(c, wx(65.9, -16.3), wz(65.9, -16.3), R, 41.5, 15.5, { ...wing, storeys: 4, seed: 0.47 }, { toward: south });
      // 西侧附属楼：沿坡退台
      const A = (72 * Math.PI) / 180;
      for (const [t, st, seed] of [[-26.7, 4, 0.51], [0, 4, 0.53], [26.7, 5, 0.57]] as [number, number, number][]) {
        massAt(c, -162 + Math.cos(A) * t, -1902 - Math.sin(A) * t, A, 26.7, 38, { ...wing, storeys: st, seed, plinth: 1.2 }, { found: 8, toward: c.toRoad });
      }
      // 连接体
      massAt(c, wx(-93.5, 18.9), wz(-93.5, 18.9), R, 39.5, 18.5, { ...wing, storeys: 2, seed: 0.59 }, { toward: south });
    },
  },
  {
    id: 'zhaoxiansi',
    name: '招贤寺旧址',
    at: [506.6, -2240.2],
    radius: 3,
    basis: '北山街61号（60号另说）。清康熙十五年重建、1918年重修成今格局，2004年列入杭州市第一批历史建筑。大殿单层硬山顶抬梁式（保留唐宋风格），青灰小青瓦双坡顶，正立面通面深褐色木格雕花隔扇门 + 前檐木柱廊，石质基座与台阶；院墙白粉抹灰、墙头青瓦压顶，嵌方形雕花漏窗，石门套黑漆木板门；院内白色单孔石拱桥与镜面水池。调研 R1（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 4.3, bay: 3.6, roof: 'hard-gable', wall: P.white, trim: WOOD_DARK, win: WIN.none, plinth: 0.9, base: P.stone, overhang: 1.8, upturn: 0.25, curve: 0.44, seed: 0.27, ridge: true, column: WOOD_DARK });
      const [m] = fromFootprint(c, s, c.toRoad, WIN.lattice);
      const front = m.style.front ?? 2;
      deckOn(c, m, front, 1.9);
      colonnade(c, m, front, 1.4, 5, { col: WOOD_DARK, r: 0.19 });
      stepsAt(c, m, front, 1.9, 4.4, 5);
      // 院墙与石门（沿北山街）
      const grot = Math.atan2(0.412, 0.911);
      const gx = 516.1;
      const gz = -2214.8;
      stoneGate(c, gx, gz, grot, 2.2, 3.0, P.stoneDark);
      const tx = Math.cos(grot);
      const tz = -Math.sin(grot);
      for (const sg of [1, -1]) {
        const x0 = gx + tx * sg * 1.7;
        const z0 = gz + tz * sg * 1.7;
        const x1 = gx + tx * sg * 15;
        const z1 = gz + tz * sg * 15;
        const y = c.ground((x0 + x1) / 2, (z0 + z1) / 2);
        wallLine(c, x0, z0, x1, z1, 2.7, P.white, P.tileDark, y);
        wallWindows(c, x0, z0, x1, z1, 3, 1.45, 0.9, y);
      }
      // 院内水池与石拱桥
      pond(c, 516, -2221, grot, 10, 6.5);
      archBridge(c, 516, -2221, grot + Math.PI / 2, 8.5, 1.9, 1.25);
    },
  },
  {
    id: 'zhaoxiansi-sengfang',
    name: '招贤寺旧址·僧房（丰子恺「湖畔小屋」所在）',
    at: [499.3, -2217.7],
    radius: 3,
    basis: '北山街61号院内。二层五开间木构楼屋，坐北朝南，木柱 + 石柱础，楼上有通长木廊；原为丰子恺「湖畔小屋」所在（1946—1948）。该轮廓在 OSM 中无名称，按位置推定为僧房。调研 R1（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 2, floorH: 3.3, bay: 2.5, roof: 'hard-gable', wall: WOOD_DARK, trim: P.redWood, win: WIN.lattice, plinth: 0.5, base: P.stone, overhang: 1.2, upturn: 0.2, curve: 0.44, seed: 0.73, ridge: true, column: WOOD_DARK });
      const [m] = fromFootprint(c, s, c.toRoad, WIN.lattice);
      const front = m.style.front ?? 2;
      const len = frontLen(m);
      balcony(c.g, m.f, front, m.hw, m.hd, len / 2, len, m.style.plinth + m.style.floorH, 1.2, P.redWood);
      deckOn(c, m, front, 1.5);
      colonnade(c, m, front, 1.2, 4, { col: WOOD_DARK, r: 0.16 });
    },
  },
  {
    id: 'qiushui',
    name: '秋水山庄',
    at: [550.4, -2244.9],
    radius: 3,
    basis: '北山街77号。1932年史量才租地兴建，仿《红楼梦》怡红院的中西式花园别墅；主楼两层砖木、西式折衷立面：白色抹灰梁柱框架 + 青砖山墙，正立面大面竖向矩形多格彩色拼花玻璃窗（满洲窗），窗上白色中式几何镂空挂落、窗下白色回纹镂空护栏板，红褐木窗框配白窗套；双坡青灰小青瓦顶，屋脊上两座对称亭式脊饰；门楼中西结合、飞檐翘角，嵌石额「秋水山庄」，黑色双开铁艺大门；围墙清水青砖、镂空花纹格窗。调研 R1（confidence high）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.6, bay: 3.6, wall: P.white, trim: tint(P.white, 0.95), base: P.stone, roof: 'hip', tile: P.tileDark, rise: 2.4, overhang: 0.5, win: WIN.lattice, plinth: 0.7, seed: 0.23, cornice: true });
      const [m] = fromFootprint(c, s, c.toRoad, WIN.lattice);
      const front = m.style.front ?? 2;
      const len = frontLen(m);
      // 两端青砖开间（贴面）与竖长窗
      for (const at of [3.15, len - 3.15]) {
        const q = frontOf(m, front, 0.05, at);
        const f = new Frame(q.x, m.f.y, q.z, q.rot);
        quad(c.g, [f.p(-3.15, m.style.plinth, 0), f.p(3.15, m.style.plinth, 0), f.p(3.15, m.eave, 0), f.p(-3.15, m.eave, 0)], f.d(0, 0, 1), plainWall(P.greyBrick));
        for (let k = 0; k < 2; k++) {
          const y = m.style.plinth + k * m.style.floorH + 0.95;
          fbox(c.g, f, 0, y - 0.12, 0.03, 1.5, 2.3, 0.06, ex(P.white, KIND.trim));
          fbox(c.g, f, 0, y, 0.06, 1.2, 2.05, 0.06, ex([0.09, 0.11, 0.14], KIND.glass, 0.3));
        }
      }
      // 亭式脊饰
      for (const sg of [1, -1]) {
        const p = m.f.p(sg * 6, m.top - 0.2, 0);
        c.g.prism(p[0], p[1], p[2], 0.42, 0.3, p[1] + 1.3, 4, m.f.rot + Math.PI / 4, ex(P.stone, KIND.stone), true);
        c.g.prism(p[0], p[1] + 1.3, p[2], 0.62, 0.1, p[1] + 1.75, 4, m.f.rot + Math.PI / 4, ex(P.tileDark, KIND.roof), true);
      }
      // 后侧附属平屋
      if (c.blocks[1]) {
        const a = blockOf(c, 1, c.toRoad);
        massIn(c, a, jiangnan({ storeys: 1, floorH: 3.2, bay: 3, roof: 'hard-gable', wall: P.white, win: WIN.lattice, plinth: 0.5, overhang: 0.6, upturn: 0.15, curve: 0.46, seed: 0.31 }), a.hw * 2, a.hd * 2, 0, 0);
      }
      // 门楼与青砖围墙
      const g = frontOf(m, front, 3.2);
      tileGate(c, g.x, g.z, g.rot, 3.0, 3.4);
      const tx = Math.cos(g.rot);
      const tz = -Math.sin(g.rot);
      for (const sg of [1, -1]) {
        const x0 = g.x + tx * sg * 2.6;
        const z0 = g.z + tz * sg * 2.6;
        const x1 = g.x + tx * sg * 20;
        const z1 = g.z + tz * sg * 20;
        const y = c.ground((x0 + x1) / 2, (z0 + z1) / 2);
        wallLine(c, x0, z0, x1, z1, 2.6, P.greyBrick, P.stone, y);
        wallWindows(c, x0, z0, x1, z1, 4, 1.4, 0.9, y);
      }
    },
  },
  {
    id: 'qiushui-back',
    name: '秋水山庄·后院楼',
    at: [540.7, -2266.3],
    radius: 3,
    basis: '秋水山庄主楼北侧的后院楼：单层（局部两层），青砖与白粉墙，双坡青瓦顶，含封火山墙与白镂空栏杆外廊；与主楼之间为曲池、假山与长廊。调研 R1（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.8, bay: 3.4, roof: 'hard-gable', wall: P.white, trim: WOOD_DARK, win: WIN.lattice, plinth: 0.6, base: P.stone, overhang: 1.5, upturn: 0.2, curve: 0.44, seed: 0.57, ridge: true, column: WOOD_DARK });
      const ms = fromFootprint(c, s, c.toRoad, WIN.lattice);
      const m = ms[0];
      const front = m.style.front ?? 2;
      deckOn(c, m, front, 1.7);
      colonnade(c, m, front, 1.3, 5, { col: WOOD_DARK, r: 0.17, rail: true });
      pond(c, 541, -2253, m.f.rot, 8, 4.5);
    },
  },
  {
    id: 'xinxin-dongzhuang',
    name: '新新饭店·董庄（中楼）',
    at: [627.5, -2289.0],
    radius: 3,
    basis: '北山街58号。1922年建，地上五层地下一层，为镇上孤云草舍的体量与高度而建。现临街体量为米白/水刷石抹灰墙，深灰色折线式大坡屋顶，顶部退台玻璃观景层，首层通长骑楼列柱柱廊与落地玻璃窗。OSM 轮廓 26.0×15.1 m 的长轴垂直于北山街，临街为 15 m 宽的一端。调研 R1（confidence high；朝向按 OSM 轮廓）。',
    build(c) {
      const cream: RGB = [0.83, 0.81, 0.75];
      const base = villa({ storeys: 5, floorH: 3.4, bay: 3.3, wall: cream, trim: tint(cream, 1.08), base: P.stone, roof: 'hip', tile: P.tileGrey, rise: 4.2, overhang: 0.7, win: WIN.tall, plinth: 0.8, seed: 0.19, cornice: true });
      const b = c.blocks[0];
      const f0 = new Frame(b.cx, c.y, b.cz, b.rot);
      const st0: BlockStyle = { ...base, storeys: 1, floorH: 3.9, roof: 'none', win: WIN.tall, front: faceToward(f0, c.toRoad[0], c.toRoad[1]), winFront: WIN.arcade };
      const r0 = block(c.g, f0, b.hw, b.hd, st0, c.found);
      arcade(c.g, f0, st0.front ?? 2, b.hw, b.hd, st0, 1.8);
      const body = massAt(c, b.cx, b.cz, b.rot, b.hw * 2, b.hd * 2, { ...base, storeys: 4, plinth: 0, roof: 'none', rise: 0 }, { y: c.y + r0.eave, toward: c.toRoad, found: 0 });
      const top = massAt(c, b.cx, b.cz, b.rot, 19, 9.5, { ...base, storeys: 1, floorH: 3.2, plinth: 0, win: WIN.strip, wall: GLASS_DARK }, { y: c.y + r0.eave + body.eave, toward: c.toRoad, found: 0 });
      dormersOn(c, top, 2, top.style.front);
    },
  },
  {
    id: 'xinxin-guyun',
    name: '新新饭店·孤云草舍（西楼）',
    at: [597.0, -2284.7],
    radius: 3,
    basis: '北山街58号。1912年刘梯青（南浔丝商）建，三层三开间，西欧古罗马科林斯式，青砖叠砌西式砖木结构：四周各层皆设回廊，廊外侧双柱合并方形立柱 + 半圆拱弧柱头 + 精铸铁艺栏杆；中间堂屋前设西式抱厦，正面三组券拱门洞，抱厦两侧各一根八角多边立柱自一楼主至三楼；抱厦屋顶上为八角红尖顶阁楼，四面开圆窗，顶上竖小旗杆；墙内嵌「孤山一片云」石刻。现状外墙已改为灰白抹灰。调研 R1（confidence high）。',
    build(c) {
      const st = villa({ storeys: 3, floorH: 3.7, bay: 2.9, wall: STUCCO_LIGHT, trim: [0.86, 0.85, 0.82], base: P.stone, roof: 'flat', parapet: 1.0, win: WIN.arcade, plinth: 0.9, seed: 0.29, cornice: true, column: [0.82, 0.81, 0.78] });
      const [m] = fromFootprint(c, st, c.toRoad, WIN.arcade);
      for (let k = 0; k < 4; k++) arcade(c.g, m.f, k, m.hw, m.hd, m.style, 1.5);
      const front = m.style.front ?? 2;
      const q = frontOf(m, front, 1.9);
      block(c.g, new Frame(q.x, m.f.y, q.z, q.rot), 3.6, 1.9, { ...st, parapet: 0.9 }, 2);
      // 八角红顶阁楼与两侧八角柱
      turret(c.g, m.f, 0, m.hd + 1.9, 1.9, m.eave, 2.0, 8, STUCCO_LIGHT, P.tileRed, 0.5, Math.PI / 8);
      for (const sg of [1, -1]) turret(c.g, m.f, sg * 4.4, m.hd + 1.9, 0.7, m.style.plinth, m.eave - m.style.plinth + 2.2, 8, STUCCO_LIGHT, P.tileRed, 0.3, Math.PI / 8);
    },
  },
  {
    id: 'xinxin-east',
    name: '新新饭店·东侧楼',
    at: [650.5, -2299.6],
    radius: 3,
    basis: '新新饭店临街东翼：多坡/四坡顶，红瓦与深灰瓦混用，正面矩形窗规整矩阵，局部退台露台。调研 R1（confidence medium）。',
    build(c) {
      const cream: RGB = [0.83, 0.81, 0.75];
      const s = villa({ storeys: 4, floorH: 3.4, bay: 3.3, wall: cream, trim: tint(cream, 1.08), base: P.stone, roof: 'hip', tile: P.tileGrey, rise: 3.6, overhang: 0.7, win: WIN.tall, plinth: 0.8, seed: 0.61, cornice: true });
      const [m] = fromFootprint(c, s, c.toRoad);
      const front = m.style.front ?? 2;
      const len = frontLen(m);
      balcony(c.g, m.f, front, m.hw, m.hd, len / 2, len * 0.6, m.style.plinth + 3 * m.style.floorH, 1.6, P.white);
    },
  },
  {
    id: 'xinxin-ruiyun',
    name: '新新饭店·瑞云楼',
    at: [642.0, -2358.6],
    radius: 3,
    basis: '新新饭店北侧坡上的独立体量：平顶/坡顶带女儿墙，含红色小穹顶塔楼与老虎窗；与84号大院（西湖山庄6号楼）仅隔坡相邻，归属待定。调研 R1（confidence medium）。',
    build(c) {
      const cream: RGB = [0.83, 0.81, 0.75];
      const s = villa({ storeys: 3, floorH: 3.4, bay: 3.3, wall: cream, trim: tint(cream, 1.08), base: P.stone, roof: 'hip', tile: P.tileGrey, rise: 3.2, overhang: 0.7, win: WIN.tall, plinth: 0.8, seed: 0.67, cornice: true });
      const ms = fromFootprint(c, s, [0, 1]);
      const m = ms[0];
      dormersOn(c, m, 2, m.style.front);
      const [sx] = endSign(m, 1, 0);
      turret(c.g, m.f, sx * (m.hw - 1.6), 0, 1.5, m.eave, 2.2, 8, cream, P.tileRed, 0.45, Math.PI / 8);
    },
  },
  // ── 西湖山庄（北山街 84 号大院）──
  {
    id: 'xihushanzhuang-2',
    name: '浙江西湖山庄·2号楼',
    at: [311.7, -2260.9],
    radius: 3,
    basis: '北山街84号大院（省委干部宿舍旧址，G20 前改建为省国宾接待中心）。2 号楼为主体量：2~3 层，米黄色干挂石材分缝外墙 + 浅色仿石方柱，深青灰色筒瓦多坡组合屋顶、檐角微翘；主入口为重檐歇山大屋顶门廊，两根粗壮矩形石柱承托、仿木梁架天花、多级花岗岩石阶与现代玻璃旋转门；中轴对称。OSM 轮廓 68.5×48.9 m 分解为一条主楼与三段南向翼楼（中轴翼最长，为入口）。调研 R1（confidence medium）。',
    build(c) {
      const ms = blocksAt(c, shanzhuangStyle(0.37, 3), c.toRoad, 2);
      const wing = ms.slice(1).reduce((a, b) => (b.hd > a.hd ? b : a));
      const q = frontOf(wing, wing.style.front ?? 2, 2.7);
      doubleEavePorch(c, q.x, q.z, q.rot, 8.6, 5.4, wing.f.y + wing.style.plinth, 4.3);
    },
  },
  {
    id: 'xihushanzhuang-5',
    name: '浙江西湖山庄·5号楼（镜湖楼）',
    at: [282.5, -2213.1],
    radius: 3,
    basis: '山庄最西一栋，长条形；2 层，深青灰瓦歇山 / 双坡顶配米黄石材墙，规整矩形窗，柱上白色仿古栏杆；2025 年完成焕新，54 间客房。调研 R1（confidence medium）。',
    build(c) {
      const s = { ...shanzhuangStyle(0.43, 2), roof: 'xieshan' as RoofKind, rise: 3.4 };
      const [m] = fromFootprint(c, s, c.toRoad);
      const front = m.style.front ?? 2;
      const len = frontLen(m);
      deckOn(c, m, front, 1.7);
      colonnade(c, m, front, 1.3, Math.max(3, Math.round(len / 3.6)), { col: tint(VILLA_STONE, 1.06), r: 0.26 });
      balcony(c.g, m.f, front, m.hw, m.hd, len / 2, len - 1.5, m.style.plinth + m.style.floorH, 1.5, P.white);
    },
  },
  {
    id: 'xihushanzhuang-6',
    name: '浙江西湖山庄·6号楼',
    at: [645.5, -2397.2],
    radius: 3,
    basis: '位于坡地北侧近瑞云楼；2~3 层，深青灰筒瓦多坡屋顶带翘角，米黄 / 米白石材墙；圆形山墙通风漏窗；侧立面山花带弧形檐口。调研 R1（confidence medium）。',
    build(c) {
      const s = { ...shanzhuangStyle(0.51, 3), roof: 'xieshan' as RoofKind, rise: 3.8 };
      const ms = blocksAt(c, s, c.toRoad, 2);
      const m = ms[0];
      for (const face of [1, 3]) roundWindow(c, m, face, faceLen(face, m.hw, m.hd) / 2, m.style.plinth + 2 * m.style.floorH + 1.9, 0.75);
    },
  },
  {
    id: 'xihushanzhuang-3',
    name: '浙江西湖山庄·3号楼',
    at: [591.0, -2423.0],
    radius: 3,
    basis: '北侧坡地大体量，依山错落，多坡与歇山组合深蓝灰瓦顶，浅米黄墙，横向矩形排窗。调研 R1（confidence medium）。',
    build(c) {
      const s = { ...shanzhuangStyle(0.59, 3), roof: 'xieshan' as RoofKind, rise: 3.8, win: WIN.strip };
      blocksAt(c, s, c.toRoad, 2);
    },
  },
  {
    id: 'xihushanzhuang-1',
    name: '浙江西湖山庄·1号楼（周建人旧居一带）',
    at: [472.6, -2415.8],
    radius: 3,
    basis: '三段折线形 / L 形平面，为大院中体量最大的单体；民国时期即 1 号楼（周建人旧居所在），现为砖混二层三开间西式别墅：青瓦黄墙、大屋顶飞檐挑角、大阳台，四周石栏山腰平台与甬道。调研 R1（confidence medium）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.7, bay: 3.6, wall: STUCCO_WARM, trim: P.white, base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 3.6, overhang: 1.2, upturn: 0.7, curve: 0.4, win: WIN.tall, plinth: 1.0, seed: 0.47, cornice: false, ridge: true, column: P.white });
      const ms = blocksAt(c, s, c.toRoad);
      const m = ms[0];
      const front = m.style.front ?? 2;
      const len = frontLen(m);
      const axisX = front % 2 === 0;
      const half = axisX ? m.hw : m.hd;
      // 正面未被翼楼占用的一段（山腰石栏平台）
      const gaps: [number, number][] = [[1.5, len - 1.5]];
      for (const k of ms.slice(1)) {
        const ddx = k.f.cx - m.f.cx;
        const ddz = k.f.cz - m.f.cz;
        const lx = ddx * Math.cos(m.f.rot) - ddz * Math.sin(m.f.rot);
        const lz = ddx * Math.sin(m.f.rot) + ddz * Math.cos(m.f.rot);
        const o = front === 2 ? lz : front === 0 ? -lz : front === 1 ? lx : -lx;
        const t = front === 2 ? lx : front === 0 ? -lx : front === 1 ? lz : -lz;
        if (o <= 0 || o - (axisX ? k.hd : k.hw) > half + 6) continue;
        const ext = axisX ? k.hw : k.hd;
        const a = t + half - ext - 1.5;
        const b = t + half + ext + 1.5;
        for (let i = gaps.length - 1; i >= 0; i--) {
          const [g0, g1] = gaps[i];
          if (b <= g0 || a >= g1) continue;
          gaps.splice(i, 1);
          if (a > g0 + 8) gaps.push([g0, a]);
          if (b < g1 - 8) gaps.push([b, g1]);
        }
      }
      const best = gaps.sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0] ?? [len / 2 - 6, len / 2 + 6];
      const tw = best[1] - best[0];
      const at = (best[0] + best[1]) / 2;
      balcony(c.g, m.f, front, m.hw, m.hd, at, Math.min(12, tw), m.style.plinth + m.style.floorH, 1.6, P.white);
      colonnade(c, m, front, 1.5, 5, { col: P.white, r: 0.24 });
      balcony(c.g, m.f, front, m.hw, m.hd, at, tw, m.style.plinth - 0.16, 4.5, P.stone);
      const [tx, tz] = facePoint(front, m.hw, m.hd, at, 2.25);
      fbox(c.g, m.f, tx, -c.found - 3, tz, axisX ? tw : 4.5, c.found + 3 + m.style.plinth - 0.16, axisX ? 4.5 : tw, ex(P.stone, KIND.stone));
    },
  },
  {
    id: 'wusi-xianfa',
    name: '五四宪法陈列馆（汤宅）',
    at: [389.8, -2311.1],
    radius: 3,
    basis: '北山街84号大院内保留的民国别墅（汤恩伯旧宅）。建于高石台之上的青砖叠砌西式别墅：面宽三间、进深五间、带檐廊，歇山式屋顶铺平瓦、屋脊北侧老虎窗，青砖一丁一顺叠砌，朱砂色块石垒砌屋基与院墙，三级垂带踏跺，屋基四面设防潮通气圆孔。OSM 轮廓 19.8×13.0 m 未含东侧平房与北面鱼池。调研 R1（confidence medium）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.4, bay: 3.3, wall: P.greyBrick, trim: P.white, base: P.redBrick, roof: 'xieshan', tile: P.tileDark, rise: 3.2, overhang: 0.8, upturn: 0.35, curve: 0.42, win: WIN.tall, plinth: 1.3, seed: 0.53, cornice: false, ridge: true, column: P.white });
      const [m] = fromFootprint(c, s, c.toRoad);
      const front = m.style.front ?? 2;
      const len = frontLen(m);
      deckOn(c, m, front, 1.8);
      colonnade(c, m, front, 1.3, 3, { col: P.white, r: 0.22 });
      stepsAt(c, m, front, 1.8, 3.6, 6);
      dormersOn(c, m, 1, (front + 2) % 4);
      // 屋基防潮通气圆孔
      for (let k = 0; k < 4; k++) roundWindow(c, m, front, ((k + 0.5) * len) / 4, 0.55, 0.14);
      for (const face of [(front + 1) % 4, (front + 3) % 4]) {
        const l2 = faceLen(face, m.hw, m.hd);
        for (let k = 0; k < 3; k++) roundWindow(c, m, face, ((k + 0.5) * l2) / 3, 0.55, 0.14);
      }
    },
  },
  // ── 竹素园 ──
  {
    id: 'zhusuyuan-lang',
    name: '竹素园·「拜石揖竹」敞廊',
    at: [-340.8, -1830.4],
    radius: 3,
    basis: '单层三段式开敞木柱廊：中央抬高为双坡歇山顶（正脊带白色镂空花饰），两侧延伸较低的双坡游廊顶，均为深灰小黑瓦；深褐色圆木柱 + 浅灰石鼓形柱础；正中悬黑底绿字「拜石揖竹」匾，两侧抱柱对联挂板；三级石阶。OSM 轮廓 11.6×7.4 m 无名称，按体量推定为该敞廊。调研 R1（confidence medium，归属为推定）。',
    build(c) {
      const b = c.blocks[0];
      const f = new Frame(b.cx, c.y, b.cz, b.rot);
      const front = faceToward(f, c.toRoad[0], c.toRoad[1]);
      const s = jiangnan({ storeys: 1, floorH: 3.4, bay: 2.6, wall: P.white, trim: WOOD_DARK, base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 1.9, overhang: 1.1, upturn: 0.6, curve: 0.38, win: WIN.none, plinth: 0.7, seed: 0.33, ridge: true, ridgeColor: P.white, column: WOOD_DARK });
      const mk = (x: number, hw: number, hd: number, st: BlockStyle): Mass => {
        const p = f.p(x, 0, 0);
        const ff = new Frame(p[0], c.y, p[2], f.rot);
        const style = { ...st, front, winFront: WIN.arcade };
        const r = block(c.g, ff, hw, hd, style, c.found);
        return { f: ff, hw, hd, eave: r.eave, top: r.top, style };
      };
      const wing = { ...s, roof: 'gable' as RoofKind, floorH: 2.9, rise: 1.2, upturn: 0.25 };
      const mid = mk(0, 3.0, b.hd, s);
      const wings = [mk(-5.0, 2.0, b.hd - 1.0, wing), mk(5.0, 2.0, b.hd - 1.0, wing)];
      deckOn(c, mid, front, 1.3);
      colonnade(c, mid, front, 1.0, 2, { rail: true, col: WOOD_DARK, r: 0.17 });
      stepsAt(c, mid, front, 1.3, 3.2, 3);
      for (const w of wings) colonnade(c, w, front, 0.9, 1, { rail: true, col: WOOD_DARK, r: 0.16 });
      const axisX = front % 2 === 0;
      const mid2 = faceLen(front, mid.hw, mid.hd) / 2;
      const [bx, bz] = facePoint(front, mid.hw, mid.hd, mid2, 1.0);
      const [gx, gz] = facePoint(front, mid.hw, mid.hd, mid2, 1.06);
      fbox(c.g, mid.f, bx, mid.eave - 0.8, bz, axisX ? 2.6 : 0.1, 0.7, axisX ? 0.1 : 2.6, ex([0.06, 0.07, 0.06], KIND.glass));
      fbox(c.g, mid.f, gx, mid.eave - 0.62, gz, axisX ? 2.1 : 0.06, 0.34, axisX ? 0.06 : 2.1, ex([0.2, 0.5, 0.3], KIND.trim, 0.3));
    },
  },
  {
    id: 'zhusuyuan-ting',
    name: '竹素园·临水亭榭',
    at: [-337.8, -1820.3],
    radius: 3,
    basis: '单层园林敞亭 / 水榭，深褐木柱梁架，微翘飞檐，深灰小青瓦，白粉墙，柱上挂白色长条楹联；柱下设桩基。OSM 轮廓 7.4×4.5 m 无名称，按体量推定为小亭。调研 R1（confidence medium，归属为推定）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.2, bay: 2.4, wall: P.white, trim: WOOD_DARK, base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 1.8, overhang: 1.1, upturn: 0.75, curve: 0.36, win: WIN.none, plinth: 0.8, seed: 0.45, ridge: true, column: WOOD_DARK });
      const [m] = fromFootprint(c, { ...s, winFront: WIN.arcade }, c.toRoad);
      for (let k = 0; k < 4; k++) colonnade(c, m, k, 0.8, Math.max(1, Math.round(faceLen(k, m.hw, m.hd) / 2.4)), { rail: true, col: WOOD_DARK, r: 0.16 });
    },
  },
  {
    id: 'zhusuyuan-xie',
    name: '竹素园·水榭式敞厅',
    at: [-285.9, -1825.8],
    radius: 3,
    basis: '临水亭榭与水榭：单层敞厅，深褐木柱梁架，微翘飞檐，深灰小青瓦，白粉墙；水面有低矮平缓木栈桥与连续栏杆。OSM 轮廓 6.9×14.5 m 无名称，按体量推定为水榭式敞厅。调研 R1（confidence medium，归属为推定）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.4, bay: 2.8, wall: P.white, trim: WOOD_DARK, base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 2.1, overhang: 1.1, upturn: 0.7, curve: 0.36, win: WIN.none, plinth: 0.7, seed: 0.27, ridge: true, column: WOOD_DARK });
      const [m] = fromFootprint(c, { ...s, winFront: WIN.arcade }, c.toWater);
      const front = m.style.front ?? 2;
      for (const face of [front, (front + 1) % 4, (front + 3) % 4]) colonnade(c, m, face, 0.9, Math.max(1, Math.round(faceLen(face, m.hw, m.hd) / 2.8)), { rail: true, col: WOOD_DARK, r: 0.17 });
    },
  },
  {
    id: 'zhusuyuan-gate',
    name: '竹素园·园门',
    at: [-330, -1836.2],
    take: false,
    rot: Math.PI,
    basis: '单开间木构出檐门架，深褐色梁柱，深色木门，悬黑底金字「竹素園」横匾；两侧石雕抱鼓石门枕石；门楼顶部单檐双坡小青瓦顶，带瓦当滴水；两侧连接白粉抹灰院墙，墙头青瓦压顶；正对门轴为白粉黛瓦照壁。OSM 仅有竹素园点位（-330,-1821），园门按北山街南侧路边推定。调研 R1（confidence medium，位置为推定）。',
    build(c) {
      woodGate(c, -330, -1836.2, Math.PI, 3.0, 3.7);
      for (const sg of [1, -1]) {
        const x0 = -330 + sg * 2.6;
        const x1 = -330 + sg * 17;
        wallLine(c, x0, -1836.2, x1, -1836.2, 2.7, P.white, P.tileDark, c.ground((x0 + x1) / 2, -1836.2));
      }
      const y2 = c.ground(-330, -1828.5);
      wallLine(c, -332.6, -1828.5, -327.4, -1828.5, 3.1, P.white, P.tileDark, y2);
      fbox(c.g, new Frame(-330, y2, -1828.5, 0), 0, -2, 0, 5.4, 2.55, 0.5, ex(P.stoneDark, KIND.stone));
    },
  },
  // ── 岳王庙 ──
  {
    id: 'yuewangmiao-paifang',
    name: '岳王庙·「碧血丹心」石牌坊',
    at: [-223.0, -1848.7],
    take: false,
    rot: YUE.rot,
    basis: '庙门神道前，四柱三门三楼青石仿木牌坊，歇山顶，高 8.88 m、宽 8.16 m；正脊宝顶、鸱吻，四角高翘；上额刻「碧血丹心」四字，上下及中间雕双龙戏珠；柱脚抱鼓石夹杆石，石质仿木斗栱与多层透雕额枋；全石无着色，中轴对称。OSM 无轮廓。调研 R1（confidence high）。',
    build(c) {
      const g = new Geo({ color: 3, aGlow: 1 });
      paifang(g, 8.16, 8.88, C.stoneLight, C.stone);
      appendKit(c, g, place(c.frame.cx, c.y, c.frame.cz, YUE.rot), KIND.stone);
    },
  },
  {
    id: 'yuewangmiao-gate',
    name: '岳王庙·门楼（山门）',
    at: [-216.7, -1870.8],
    take: false,
    rot: YUE.rot,
    basis: '清代重檐歇山顶木构两层，面阔五间、进深二进、带前后副檐，雕梁画栋；十二根红漆柱，中轴黑底镏金竖匾「岳王庙」；门前明代石狮一对，多级石阶；两侧接八字形赭红色围墙，墙顶青瓦压檐；门内为天井院落，青石甬道长 23 m 通向正殿。门楼在 OSM 中无轮廓；东西配殿之间的院墙与广场西侧围墙按院落多边形推定。调研 R1（confidence high）。',
    build(c) {
      const f = c.frame;
      const RED: RGB = [0.5, 0.12, 0.09];
      const GOLD: RGB = [0.78, 0.58, 0.2];
      const s = jiangnan({ wall: P.white, trim: RED, base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 3.4, overhang: 1.7, upturn: 0.95, curve: 0.36, win: WIN.none, plinth: 1.1, seed: 0.57, ridge: true, column: RED });
      const ms = tieredAt(c, f, s, [{ w: 22, d: 10, h: 5.0 }, { w: 22, d: 10, h: 3.3, roof: 'xieshan', win: WIN.lattice, wall: RED }], YUE_FRONT, { skirt: 1.4 });
      const lo = ms[0];
      const up = ms[1];
      const front = lo.style.front ?? 2;
      const len = faceLen(front, lo.hw, lo.hd);
      const axisX = front % 2 === 0;
      const [dx, dz] = faceDir(front);
      const out = f.d(dx, 0, dz);
      // 门洞与前后红漆柱
      const [ox, oz] = facePoint(front, lo.hw, lo.hd, len / 2, 0.05);
      fbox(c.g, lo.f, ox, lo.style.plinth, oz, axisX ? 15 : 0.06, 3.9, axisX ? 0.06 : 15, ex([0.1, 0.05, 0.04], KIND.glass, 0.12));
      deckOn(c, lo, front, 1.9);
      colonnade(c, lo, front, 1.4, 5, { col: RED, r: 0.33 });
      colonnade(c, lo, (front + 2) % 4, 1.4, 5, { col: RED, r: 0.33 });
      stepsAt(c, lo, front, 1.9, 15, 7);
      const [bx, bz] = facePoint(front, lo.hw, lo.hd, len / 2, 1.4);
      fbox(c.g, lo.f, bx, lo.eave - 0.8, bz, axisX ? len : 0.5, 0.8, axisX ? 0.5 : len, ex(GOLD, KIND.trim), true);
      // 下檐顶的石栏与竖匾
      fbox(c.g, up.f, 0, -0.1, 0, up.hw * 2 + 0.5, 1.0, up.hd * 2 + 0.5, ex([0.78, 0.77, 0.73], KIND.stone));
      const ul = faceLen(front, up.hw, up.hd);
      const [px, pz] = facePoint(front, up.hw, up.hd, ul / 2, 0.1);
      const [qx, qz] = facePoint(front, up.hw, up.hd, ul / 2, 0.16);
      fbox(c.g, up.f, px, up.eave - 2.2, pz, axisX ? 1.6 : 0.1, 2.3, axisX ? 0.1 : 1.6, ex(GOLD, KIND.trim, 0.3));
      fbox(c.g, up.f, qx, up.eave - 2.05, qz, axisX ? 1.25 : 0.08, 2.0, axisX ? 0.08 : 1.25, ex([0.08, 0.07, 0.06], KIND.glass));
      for (const sg of [1, -1]) {
        const [sx, sz] = facePoint(front, lo.hw, lo.hd, len / 2 + sg * 9.2, 5.4);
        const p = lo.f.p(sx, 0, sz);
        stoneLion(c, p[0], p[2], Math.atan2(out[0], out[2]), c.ground(p[0], p[2]));
      }
      // 八字墙、院墙
      const seg = (a: [number, number], b: [number, number]): void => {
        const p = f.p(a[0], 0, a[1]);
        const q = f.p(b[0], 0, b[1]);
        wallLine(c, p[0], p[2], q[0], q[2], 3.0, OCHRE_RED, P.tileDark, c.ground((p[0] + q[0]) / 2, (p[2] + q[2]) / 2));
      };
      for (const sg of [1, -1]) {
        seg([sg * 11.2, 4.2], [sg * 18, 9]);
        seg([sg * 11.2, -4.5], [sg > 0 ? 16.5 : -12.85, -23]);
      }
      seg([18, 9], [30.7, 9]);
      seg([-18, 9], [-26, 9]);
      seg([-26, 9], [-26, 38.2]);
    },
  },
  {
    id: 'yuewangmiao-zhonglieci',
    name: '岳王庙·忠烈祠正殿',
    at: [-202.9, -1913.1],
    radius: 3,
    basis: '重檐歇山顶，正脊吻兽，深灰青灰筒瓦；二层横向通长矩形木格花窗带、檐下「心昭天日」横匾（叶剑英 1979 年题）；一层中央为深红木柱列柱门廊与挂落，两侧石砌墙各设一处圆形雕花漏窗；殿前石台基、石栏与铺石庭院，中轴置大型带顶青铜香炉。调研 R1（confidence high）。',
    build(c) {
      const RED: RGB = [0.5, 0.12, 0.09];
      const b = c.blocks[0];
      const s = jiangnan({ wall: STONE_HALL, trim: RED, base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 3.8, overhang: 1.8, upturn: 1.0, curve: 0.36, win: WIN.none, plinth: 1.3, seed: 0.39, ridge: true, column: RED });
      const ms = tieredAt(c, new Frame(b.cx, c.y, b.cz, b.rot), s, [{ w: b.hw * 2, d: b.hd * 2, h: 5.4 }, { w: b.hw * 2, d: b.hd * 2, h: 3.4, roof: 'xieshan', win: WIN.lattice, wall: RED }], YUE_FRONT, { skirt: 1.5 });
      const lo = ms[0];
      const up = ms[1];
      const front = lo.style.front ?? 0;
      const len = faceLen(front, lo.hw, lo.hd);
      const axisX = front % 2 === 0;
      const [ox, oz] = facePoint(front, lo.hw, lo.hd, len / 2, 0.05);
      fbox(c.g, lo.f, ox, lo.style.plinth, oz, axisX ? 16 : 0.06, 4.0, axisX ? 0.06 : 16, ex([0.1, 0.05, 0.04], KIND.glass, 0.12));
      deckOn(c, lo, front, 2.0);
      colonnade(c, lo, front, 1.5, 5, { col: RED, r: 0.34 });
      stepsAt(c, lo, front, 2.0, 13, 8);
      for (const face of [(front + 1) % 4, (front + 3) % 4]) roundWindow(c, lo, face, faceLen(face, lo.hw, lo.hd) / 2, lo.style.plinth + 2.7, 1.0);
      fbox(c.g, up.f, 0, -0.1, 0, up.hw * 2 + 0.5, 1.0, up.hd * 2 + 0.5, ex([0.78, 0.77, 0.73], KIND.stone));
      const ul = faceLen(front, up.hw, up.hd);
      const [px, pz] = facePoint(front, up.hw, up.hd, ul / 2, 0.1);
      const [qx, qz] = facePoint(front, up.hw, up.hd, ul / 2, 0.16);
      fbox(c.g, up.f, px, up.eave - 1.75, pz, axisX ? 5.6 : 0.1, 1.7, axisX ? 0.1 : 5.6, ex([0.1, 0.08, 0.06], KIND.trim));
      fbox(c.g, up.f, qx, up.eave - 1.6, qz, axisX ? 5.2 : 0.08, 1.4, axisX ? 0.08 : 5.2, ex([0.86, 0.68, 0.2], KIND.trim, 0.3));
      const q = frontOf(lo, front, 13);
      incenseBurner(c, q.x, q.z, q.rot, c.ground(q.x, q.z));
    },
  },
  {
    id: 'yuewangmiao-peidian-west',
    name: '岳王庙·西配殿',
    at: [-224.8, -1903.0],
    radius: 3,
    basis: '正殿两侧对称布置，单层坡顶带翘角，白墙灰瓦，青石台基。调研 R1（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 4.0, bay: 3.3, wall: P.white, trim: tint(P.white, 0.92), base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 2.2, overhang: 1.1, upturn: 0.65, curve: 0.38, win: WIN.lattice, plinth: 0.7, seed: 0.43, ridge: true, column: [0.5, 0.12, 0.09] });
      const [m] = fromFootprint(c, s, YUE_X);
      const front = m.style.front ?? 1;
      deckOn(c, m, front, 1.3);
      colonnade(c, m, front, 1.0, 2, { col: [0.5, 0.12, 0.09], r: 0.2 });
      stepsAt(c, m, front, 1.3, 3.4, 4);
    },
  },
  {
    id: 'yuewangmiao-peidian-east',
    name: '岳王庙·东配殿',
    at: [-189.5, -1892.1],
    radius: 3,
    basis: '正殿两侧对称布置，单层坡顶带翘角，白墙灰瓦，青石台基。调研 R1（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 4.0, bay: 3.3, wall: P.white, trim: tint(P.white, 0.92), base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 2.2, overhang: 1.1, upturn: 0.65, curve: 0.38, win: WIN.lattice, plinth: 0.7, seed: 0.47, ridge: true, column: [0.5, 0.12, 0.09] });
      const [m] = fromFootprint(c, s, [-YUE_X[0], -YUE_X[1]]);
      const front = m.style.front ?? 3;
      deckOn(c, m, front, 1.3);
      colonnade(c, m, front, 1.0, 2, { col: [0.5, 0.12, 0.09], r: 0.2 });
      stepsAt(c, m, front, 1.3, 3.4, 4);
    },
  },
  {
    id: 'yuewangmiao-qizhongci',
    name: '岳王庙·启忠祠（岳飞纪念馆）',
    at: [-260.0, -1949.9],
    radius: 3,
    basis: '位于忠烈祠西侧，祭祀岳飞父母及五子五媳；现为岳飞纪念馆，内陈列南宋石翁仲等文物。OSM 轮廓 22.9×10.7 m。按单层歇山顶、白粉墙、朱红檐柱的祠堂形制建模。调研 R1（confidence medium）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 4.6, bay: 3.8, wall: P.white, trim: [0.5, 0.12, 0.09], base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 2.8, overhang: 1.4, upturn: 0.8, curve: 0.37, win: WIN.lattice, plinth: 0.9, seed: 0.61, ridge: true, column: [0.5, 0.12, 0.09] });
      const [m] = fromFootprint(c, s, YUE_FRONT);
      const front = m.style.front ?? 2;
      deckOn(c, m, front, 1.6);
      colonnade(c, m, front, 1.2, 5, { col: [0.5, 0.12, 0.09], r: 0.26 });
      stepsAt(c, m, front, 1.6, 4.4, 5);
    },
  },
  {
    id: 'yuewangmiao-qizhong-west',
    name: '岳王庙·启忠祠西配房',
    at: [-282.4, -1946.1],
    radius: 3,
    basis: '启忠祠两侧的配房（OSM 10.0×7.5 m，无名称）。按白粉墙、硬山顶、木格窗的祠堂配房形制建模。调研 R1（confidence low，归属为推定）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.6, bay: 3.3, roof: 'hard-gable', wall: P.white, trim: WOOD_DARK, base: P.stone, tile: P.tileDark, overhang: 0.7, upturn: 0.2, curve: 0.44, win: WIN.lattice, plinth: 0.5, seed: 0.37, ridge: true }), YUE_X);
    },
  },
  {
    id: 'yuewangmiao-qizhong-east',
    name: '岳王庙·启忠祠东配房',
    at: [-241.3, -1934.1],
    radius: 3,
    basis: '启忠祠两侧的配房（OSM 9.9×7.5 m，无名称）。按白粉墙、硬山顶、木格窗的祠堂配房形制建模。调研 R1（confidence low，归属为推定）。',
    build(c) {
      fromFootprint(c, jiangnan({ storeys: 1, floorH: 3.6, bay: 3.3, roof: 'hard-gable', wall: P.white, trim: WOOD_DARK, base: P.stone, tile: P.tileDark, overhang: 0.7, upturn: 0.2, curve: 0.44, win: WIN.lattice, plinth: 0.5, seed: 0.41, ridge: true }), [-YUE_X[0], -YUE_X[1]]);
    },
  },
  {
    id: 'yuewangmiao-beilang',
    name: '岳王庙·碑廊（水榭）',
    at: [-281.3, -1927.7],
    radius: 3,
    basis: '忠烈祠西侧、启忠祠南侧，临院内水池的建筑（OSM 16.8×10.2 m，无名称）。墓园南北两侧各有一处碑廊，共存历代碑刻 128 方；此轮廓按位置推定为北侧碑廊：单层、白粉墙、木格长窗、灰瓦歇山顶。调研 R1（confidence low，归属为推定）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.6, bay: 3.4, wall: P.white, trim: WOOD_DARK, base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 2.4, overhang: 1.2, upturn: 0.7, curve: 0.37, win: WIN.lattice, plinth: 0.6, seed: 0.29, ridge: true, column: WOOD_DARK });
      const [m] = fromFootprint(c, s, YUE_FRONT);
      const front = m.style.front ?? 2;
      deckOn(c, m, front, 1.4);
      colonnade(c, m, front, 1.05, 4, { rail: true, col: WOOD_DARK, r: 0.18 });
    },
  },
  {
    id: 'yuewangmiao-muyuan',
    name: '岳王庙·墓园（岳飞墓、岳云墓）',
    at: [-316, -1898],
    take: false,
    rot: YUE.rot,
    basis: '墓园坐西向东，位于忠烈祠西；两座并列圆形覆草封土堆，周围弧形石砌护圈，左大右小（岳飞墓在南、岳云墓在北）；前设青灰石碑（螭首碑额）、石供桌、三足石香炉、覆莲座石瓶烛台，平铺石板拜台与矮栏板；另有「尽忠报国」牌坊与四奸跪像（1979 年据汤阴铁像复制）。OSM 仅有岳飞墓节点，岳云墓与牌坊、跪像按对称关系推定。调研 R1（confidence high，位置为推定）。',
    build(c) {
      const f = c.frame;
      const W = (lx: number, lz: number): [number, number] => {
        const p = f.p(lx, 0, lz);
        return [p[0], p[2]];
      };
      const [ax, az] = W(0, 0);
      mound(c, ax, az, 3.3);
      const [bx, bz] = W(0, -7.8);
      mound(c, bx, bz, 2.5);
      // 石板拜台与矮栏板
      const [px, pz] = W(9.5, -3.9);
      const py = c.ground(px, pz);
      const pf = new Frame(px, py, pz, YUE.rot);
      const st = ex(P.stone, KIND.stone);
      fbox(c.g, pf, 0, -3, 0, 12, 3.35, 17, st);
      for (const sg of [1, -1]) fbox(c.g, pf, 0, 0.35, sg * 8.3, 12, 0.75, 0.32, ex(tint(P.stone, 1.1), KIND.stone));
      // 碑、供桌、石香炉
      for (const [lz, big] of [[0, 1], [-7.8, 0]] as [number, number][]) {
        const [sx, sz] = W(big ? 5.6 : 5.0, lz);
        const g = new Geo({ color: 3, aGlow: 1 });
        stele(g, 0, 0, 0, big ? 2.6 : 2.0);
        appendKit(c, g, place(sx, py + 0.35, sz, YUE.rot + Math.PI / 2), KIND.stone);
        fbox(c.g, pf, big ? -1.9 : -2.5, 0.35, lz + 3.9, 1.0, 0.85, 1.9, ex(tint(P.stone, 1.08), KIND.stone));
        const [ix, iz] = W(big ? 9.4 : 8.8, lz);
        c.g.prism(ix, py + 0.35, iz, 0.4, 0.46, py + 1.0, 8, 0, st, true);
      }
      // 四奸跪像
      const iron = ex([0.13, 0.12, 0.12], KIND.trim);
      for (let k = 0; k < 4; k++) {
        const lz = -1.8 + k * 1.2;
        fbox(c.g, pf, 4.3, 0.35, lz, 0.62, 0.6, 0.62, iron);
        fbox(c.g, pf, 4.3, 0.95, lz, 0.36, 0.4, 0.36, iron);
      }
      // 「尽忠报国」牌坊
      const [fx, fz] = W(18.2, -3.9);
      const g2 = new Geo({ color: 3, aGlow: 1 });
      paifang(g2, 6.4, 5.2, C.stoneLight, C.stone);
      appendKit(c, g2, place(fx, c.ground(fx, fz), fz, YUE.rot + Math.PI / 2), KIND.stone);
    },
  },
  {
    id: 'yuewangmiao-wall',
    name: '岳王庙·院墙',
    at: [-255, -1887],
    take: false,
    rot: YUE.rot,
    basis: '赭红色院墙、墙顶青瓦压檐，沿 OSM 院落多边形（way 435906176）一周；岳庙广场南缘向街敞开。墙线为院落边界，墙高与色彩按实景照片。调研 R1（confidence high）。',
    build(c) {
      const pts: [number, number][] = [[-48.4, -86.7], [8.5, -86.2], [11.2, -62.7], [60.5, -66.1], [63.6, -54.4], [69.7, -53.3], [71.7, 0.9], [72.0, 5.7], [72.5, 18.3], [73.2, 39.6], [54.2, 40.2], [55.5, 44.9], [48.3, 35.7], [41.2, 35.8], [35.1, 35.9], [28.8, 43.9], [12.8, 42.9], [10.5, 42.8], [-14.0, 43.2], [-84.4, 60.5], [-84.8, 45.4], [-85.1, 30.6], [-86.7, 23.1], [-87.5, 18.6], [-84.4, -1.0], [-67.6, -20.6], [-62.5, -31.7], [-51.5, -66.7]];
      const open = [11, 12, 13, 14, 15];
      for (let i = 0; i < pts.length; i++) {
        if (open.includes(i)) continue;
        const a = yueAt(pts[i][0], pts[i][1]);
        const b = yueAt(pts[(i + 1) % pts.length][0], pts[(i + 1) % pts.length][1]);
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 16));
        for (let k = 0; k < n; k++) {
          const x0 = a[0] + ((b[0] - a[0]) * k) / n;
          const z0 = a[1] + ((b[1] - a[1]) * k) / n;
          const x1 = a[0] + ((b[0] - a[0]) * (k + 1)) / n;
          const z1 = a[1] + ((b[1] - a[1]) * (k + 1)) / n;
          wallLine(c, x0, z0, x1, z1, 3.0, OCHRE_RED, P.tileDark, c.ground((x0 + x1) / 2, (z0 + z1) / 2));
        }
      }
    },
  },
];

// ── 北山街中段（调研 R2）用到的辅助 ──

const CREAM_YELLOW: RGB = [0.84, 0.77, 0.56];
const TILE_ORANGE: RGB = [0.62, 0.29, 0.17];
const TUDOR_RED: RGB = [0.52, 0.2, 0.15];
const OCHRE_STUCCO: RGB = [0.77, 0.64, 0.41];
const BRICK_MIX: RGB = [0.46, 0.27, 0.23];
const YELLOW_PLASTER: RGB = [0.81, 0.71, 0.43];
const RED_STONE: RGB = [0.44, 0.26, 0.2];

/** 按轮廓分解出的第 i 个体块建体块（统一取轮廓中心的地坪标高）。 */
function blockMass(c: SpecCtx, i: number, s: BlockStyle, toward: [number, number], winFront?: number): Mass {
  const b = c.blocks[i];
  return massAt(c, b.cx, b.cz, b.rot, b.hw * 2, b.hd * 2, s, { y: c.y, found: c.found, toward, winFront });
}

/** 屋顶露台：平台面 + 四周矮栏墙。 */
function roofTerrace(c: SpecCtx, m: Mass, rail: RGB = P.white, h = 0.95): void {
  const y = m.eave;
  fbox(c.g, m.f, 0, y, 0, m.hw * 2, 0.2, m.hd * 2, ex(P.stone, KIND.trim));
  const t = 0.24;
  const e = ex(rail, KIND.trim);
  for (const sg of [1, -1]) {
    fbox(c.g, m.f, 0, y + 0.2, sg * (m.hd - t / 2), m.hw * 2, h, t, e);
    fbox(c.g, m.f, sg * (m.hw - t / 2), y + 0.2, 0, t, h, m.hd * 2 - t * 2, e);
  }
}

/** 合院天井的内向坡檐（四水归堂）：自檐口向天井内出挑下坡。f 为天井中心坐标系。 */
function courtEaves(c: SpecCtx, f: Frame, hw: number, hd: number, y: number, drop: number, o: number, tile: RGB, trim: RGB): void {
  const t = ex(tile, KIND.roof);
  const tr = ex(trim, KIND.trim);
  const out: V3[] = [f.p(hw, y, hd), f.p(-hw, y, hd), f.p(-hw, y, -hd), f.p(hw, y, -hd)];
  const inn: V3[] = [f.p(hw - o, y - drop, hd - o), f.p(-(hw - o), y - drop, hd - o), f.p(-(hw - o), y - drop, -(hd - o)), f.p(hw - o, y - drop, -(hd - o))];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quad(c.g, [out[i], out[j], inn[j], inn[i]], [0, 1, 0], t);
    const d: V3 = [inn[i][0] - out[i][0], 0, inn[i][2] - out[i][2]];
    const a: V3 = [inn[i][0], inn[i][1] - 0.18, inn[i][2]];
    const b: V3 = [inn[j][0], inn[j][1] - 0.18, inn[j][2]];
    quad(c.g, [inn[i], inn[j], b, a], d, tr);
  }
}

/** 阶梯状山花（Art Deco）：自下而上收窄的若干级墙体，顶部加放射状小条。局部 +z 朝外。 */
function steppedGable(c: SpecCtx, f: Frame, y: number, z: number, steps: [number, number][], wall: RGB, trim: RGB): void {
  let yy = y;
  for (const [sw, sh] of steps) {
    fbox(c.g, f, 0, yy, z, sw, sh, 0.6, plainWall(wall, 0, 2));
    fbox(c.g, f, 0, yy + sh, z, sw + 0.24, 0.16, 0.8, ex(trim, KIND.trim));
    yy += sh;
  }
  const n = 5;
  for (let i = 0; i < n; i++) {
    const t = (i - (n - 1) / 2) / ((n - 1) / 2);
    fbox(c.g, f, t * 1.5, yy, z, 0.26, 0.95 * (1 - Math.abs(t) * 0.55), 0.5, ex(trim, KIND.trim));
  }
}

/** Art Deco 门头：倒八角折角门洞 + 采光玻璃 + 石匾。局部 +z 朝外，y0 为地坪标高（相对 f.y）。 */
function decoPortal(c: SpecCtx, f: Frame, w: number, h: number, y0: number, wall: RGB): void {
  const z = 0.08;
  const hw = w / 2;
  const yc = y0 + h;
  const ch = h * 0.24;
  const cw = h * 0.24;
  const yd = y0 + h * 0.58;
  const glass = ex([0.1, 0.13, 0.15], KIND.glass, 0.3);
  const door = ex([0.2, 0.13, 0.09], KIND.glass, 0.12);
  const out = f.d(0, 0, 1);
  quad(c.g, [f.p(-hw, y0, z), f.p(hw, y0, z), f.p(hw, yc, z), f.p(-hw, yc, z)], out, glass);
  quad(c.g, [f.p(-hw, y0, z + 0.05), f.p(hw, y0, z + 0.05), f.p(hw, yd, z + 0.05), f.p(-hw, yd, z + 0.05)], out, door);
  const wallE = plainWall(wall, 0, 2);
  tri(c.g, [f.p(-hw, yc - ch, z + 0.1), f.p(-hw + cw, yc, z + 0.1), f.p(-hw, yc, z + 0.1)], out, wallE);
  tri(c.g, [f.p(hw, yc - ch, z + 0.1), f.p(hw, yc, z + 0.1), f.p(hw - cw, yc, z + 0.1)], out, wallE);
  const st = ex(P.stone, KIND.stone);
  fbox(c.g, f, -hw - 0.24, y0, 0.14, 0.48, h, 0.5, st);
  fbox(c.g, f, hw + 0.24, y0, 0.14, 0.48, h, 0.5, st);
  fbox(c.g, f, 0, yc, 0.14, w + 0.96, 0.46, 0.5, st);
  fbox(c.g, f, 0, yc + 0.8, 0.12, w * 0.92, 0.82, 0.18, ex([0.82, 0.79, 0.72], KIND.stone));
  fbox(c.g, f, 0, yc + 1.03, 0.23, w * 0.72, 0.36, 0.05, ex([0.2, 0.16, 0.12], KIND.trim));
}

/** 都铎式半木构山花：白色山墙上贴棕红色木条（横梁 + 立柱）。zf 为山墙所在局部 z。 */
function tudorGable(c: SpecCtx, f: Frame, hw: number, y0: number, y1: number, zf: number, col: RGB): void {
  const e = ex(col, KIND.trim);
  const z = zf + 0.07;
  fbox(c.g, f, 0, y0, z, hw * 2, 0.3, 0.14, e);
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const x = -hw + (i / n) * hw * 2;
    const hh = (y1 - y0) * (1 - Math.abs(x) / hw);
    fbox(c.g, f, x, y0, z, 0.26, Math.max(0.25, hh), 0.14, e);
  }
  fbox(c.g, f, 0, y0 + (y1 - y0) * 0.4, z, hw * 1.2, 0.26, 0.14, e);
}

// ── 北山街中段（调研 R2）──
const R2: NamedSpec[] = [
  {
    id: 'chunrunlu',
    name: '春润庐',
    at: [688.4, -2322.0],
    radius: 3,
    basis: '北山街。民国西式花园洋楼，两层半、三开间进深三间：淡黄抹灰外墙、白门框窗台栏杆、暗红木窗木门；庑殿式屋顶铺橙红色琉璃瓦；坐一米多高石台基；一层四根爱奥尼立柱撑外廊，二层中部原为弧形凸出阳台（后封堵改窗）、两侧厢房前小露台，三层阁楼南面露台；沿街为西式花饰门楼配铸铁花饰大门与围墙。OSM 轮廓 12.4×11.6 m 对应南侧润庐主体（北幢春庐无轮廓）。调研 R2（confidence high）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.6, bay: 3.1, wall: CREAM_YELLOW, trim: P.white, base: P.stone, roof: 'none', tile: TILE_ORANGE, win: WIN.tall, plinth: 1.1, seed: 0.23, cornice: true });
      const m = mass(c, s, 12.4, 11.6, 0, 0, 0, 0, c.toRoad);
      const front = m.style.front ?? 2;
      const len = frontLen(m);
      deckOn(c, m, front, 1.9);
      colonnade(c, m, front, 1.5, 3, { col: P.white, r: 0.26 });
      stepsAt(c, m, front, 1.9, 4.4, 6);
      const y2 = m.style.plinth + m.style.floorH;
      balcony(c.g, m.f, front, m.hw, m.hd, len / 2, 3.6, y2, 1.5, P.white);
      balcony(c.g, m.f, front, m.hw, m.hd, 1.7, 2.2, y2, 1.0, P.white);
      balcony(c.g, m.f, front, m.hw, m.hd, len - 1.7, 2.2, y2, 1.0, P.white);
      roofTerrace(c, m, P.white, 0.95);
      massIn(c, m, { ...s, storeys: 1, floorH: 2.7, plinth: 0, roof: 'wudian', rise: 2.0, overhang: 0.75, upturn: 0.3, curve: 0.46, ridge: true, bay: 2.7 }, 8.4, 6.6, 0, -1.4, m.eave + 0.2);
      // 沿街门楼与围墙
      const q = frontOf(m, front, 4.4);
      const gy = c.ground(q.x, q.z);
      tileGate(c, q.x, q.z, q.rot, 3.0, 3.3);
      const tx = Math.cos(q.rot);
      const tz = -Math.sin(q.rot);
      for (const sg of [1, -1]) {
        const x0 = q.x + tx * sg * 2.4;
        const z0 = q.z + tz * sg * 2.4;
        const x1 = q.x + tx * sg * 7.6;
        const z1 = q.z + tz * sg * 7.6;
        wallLine(c, x0, z0, x1, z1, 2.3, P.white, P.tileDark, c.ground((x0 + x1) / 2, (z0 + z1) / 2));
      }
    },
  },
  {
    id: 'putijingshe',
    name: '菩提精舍（前一进）',
    at: [748.9, -2394.3],
    radius: 3,
    basis: '北山街。砖木结构歇山顶传统建筑，平面八开间，殿内五排共四十根青石柱撑起牛腿、檀、枋、椽屋架，上铺本瓦，飞檐翘角；地面青石板中央嵌汉白玉石龙形石雕，正中入口设一横狭天井。沿北山街入口为三开间四柱木构重檐牌楼，檐角大幅上翘，原木色立柱与额枋，悬黑底金字「菩提精舍」匾额，柱上有红底金字楹联；两侧接青灰砖砌院墙，墙上排布抹角海棠形凹凸线框粉壁装饰。OSM 轮廓 24.8×10.4 m 对应前一进大殿。调研 R2（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 4.6, bay: 3.1, roof: 'xieshan', wall: P.white, trim: WOOD_DARK, base: P.stone, win: WIN.none, plinth: 0.9, overhang: 1.7, upturn: 0.75, curve: 0.36, seed: 0.33, ridge: true, column: WOOD_DARK });
      const m = mass(c, s, 25, 10.4, 0, 0, 0, 0, c.toRoad, WIN.lattice);
      const front = m.style.front ?? 0;
      deckOn(c, m, front, 1.6);
      colonnade(c, m, front, 1.2, 8, { col: WOOD_DARK, r: 0.2 });
      stepsAt(c, m, front, 1.6, 5.0, 5);
      // 沿街木构重檐牌楼与青砖院墙
      const q = frontOf(m, front, 5.6);
      const gy = c.ground(q.x, q.z);
      const g = new Geo({ color: 3, aGlow: 1 });
      paifang(g, 9.6, 6.4, C.wood, C.tile);
      appendKit(c, g, place(q.x, gy, q.z, q.rot), KIND.trim);
      const tx = Math.cos(q.rot);
      const tz = -Math.sin(q.rot);
      for (const sg of [1, -1]) {
        const x0 = q.x + tx * sg * 5.2;
        const z0 = q.z + tz * sg * 5.2;
        const x1 = q.x + tx * sg * 13.6;
        const z1 = q.z + tz * sg * 13.6;
        const y = c.ground((x0 + x1) / 2, (z0 + z1) / 2);
        wallLine(c, x0, z0, x1, z1, 3.0, P.greyBrick, P.tileDark, y);
        const wf = new Frame((x0 + x1) / 2, y, (z0 + z1) / 2, Math.atan2(-(z1 - z0), x1 - x0));
        for (let i = 0; i < 3; i++) {
          for (const sz of [0.25, -0.25]) fbox(c.g, wf, -2.8 + i * 2.8, 1.15, sz, 1.9, 1.3, 0.06, ex(P.white, KIND.trim));
        }
      }
    },
  },
  {
    id: 'dangshiguan',
    name: '杭州党史馆（菩提精舍后一进）',
    at: [735.9, -2410.1],
    radius: 3,
    basis: '菩提精舍后一进，中西合璧砖木结构两层合院式展馆：白粉墙配仿石柱线脚；楼顶一圈回廊形大阳台，四周石栏杆围合；二层环通走廊配西式宝瓶式镂空栏杆，中部廊道微凸成折线桥状；正面二层对称两扇方形雕花漏窗；四水归堂式内天井，四面内向坡檐、落地深色木隔扇门，天井中心设石砌水池。OSM 轮廓 24.8×14 m 对应后一进合院（前一进为 OSM 菩提精舍 way）。调研 R2（confidence medium）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.5, bay: 3.1, wall: P.white, trim: tint(P.white, 0.94), base: P.stone, roof: 'flat', parapet: 1.0, tile: P.tileDark, win: WIN.lattice, plinth: 0.8, seed: 0.41, cornice: true });
      const za = c.frame.d(0, 0, 1);
      const intoA: [number, number] = [za[0], za[2]];
      const intoB: [number, number] = [-za[0], -za[2]];
      const mF = mass(c, s, 4, 24.8, 5, 0, 0, 0, c.toRoad, WIN.lattice);
      const mB = mass(c, { ...s, seed: 0.43 }, 4, 24.8, -5, 0, 0, 0, c.toRoad, WIN.lattice);
      const mA = mass(c, { ...s, seed: 0.45 }, 6, 4.4, 0, -10.2, 0, 0, intoA, WIN.lattice);
      const mC = mass(c, { ...s, seed: 0.47 }, 6, 4.4, 0, 10.2, 0, 0, intoB, WIN.lattice);
      // 二层环通走廊 + 宝瓶栏杆
      const y2 = s.plinth + s.floorH;
      balcony(c.g, mF.f, 3, mF.hw, mF.hd, 12.4, 16, y2, 1.2, P.white);
      balcony(c.g, mB.f, 1, mB.hw, mB.hd, 12.4, 16, y2, 1.2, P.white);
      balcony(c.g, mA.f, mA.style.front ?? 2, mA.hw, mA.hd, 3, 3.6, y2, 1.2, P.white);
      balcony(c.g, mC.f, mC.style.front ?? 0, mC.hw, mC.hd, 3, 3.6, y2, 1.2, P.white);
      // 四水归堂：天井内向坡檐 + 中心水池
      courtEaves(c, c.frame, 3, 8, mF.eave, 0.9, 1.5, P.tileDark, P.white);
      pond(c, c.frame.cx, c.frame.cz, c.frame.rot, 3.0, 6.0);
    },
  },
  {
    id: 'wangzhuang',
    name: '王庄',
    at: [752.5, -2431.9],
    radius: 3,
    basis: '北山街。三层西式建筑（建筑面积 744.13 m²、29 间房）：一、二层青砖实叠墙体（卧式重叠砌法），南面外墙大量采用爱奥尼克倚柱；一、二层正面宽四间进深三间，三层面积较小正面宽两间进深两间；坡面分别朝东西两侧铺橙红色琉璃瓦，屋檐下面向西湖的白色山墙镶嵌棕红色几何对称线条，正中三角山花呈红白半木构样式；二楼屋顶为大露台，围灰白色瓶形石栏杆；屋面局部坡顶开老虎窗。OSM 轮廓 19×10.4 m 为主楼。调研 R2（confidence high）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.6, bay: 4.75, wall: P.greyBrick, trim: P.white, base: P.stone, roof: 'none', tile: TILE_ORANGE, win: WIN.tall, plinth: 1.0, seed: 0.31, cornice: true, column: P.white });
      const m = mass(c, s, 19, 10.4, 0, 0, 0, 0, c.toRoad, WIN.arcade);
      const front = m.style.front ?? 2;
      arcade(c.g, m.f, front, m.hw, m.hd, m.style, 1.8);
      stepsAt(c, m, front, 1.8, 6.0, 6);
      roofTerrace(c, m, [0.8, 0.79, 0.75], 1.0);
      const t3 = massIn(c, m, { ...s, storeys: 1, floorH: 3.2, plinth: 0, roof: 'gable', rise: 2.6, overhang: 0.6, upturn: 0, curve: 0.5, ridge: true, win: WIN.tall, bay: 3.5, wall: P.white, trim: P.white, base: P.white }, 7.0, 7.2, 0, 0, m.eave + 0.2);
      tudorGable(c, t3.f, t3.hw, t3.eave, t3.top, t3.hd, TUDOR_RED);
      dormersOn(c, t3, 1, 1, 1.4);
      dormersOn(c, t3, 1, 3, 1.4);
    },
  },
  {
    id: 'baoqing',
    name: '抱青别墅（杭州国画院美术馆）',
    at: [837.1, -2479.9],
    radius: 3,
    basis: '北山街38号。三层西式主楼：一、二层朝南面设外廊，由八根砖砌方柱等距支撑，柱间以圆弧拱顶连接形成七个券拱门洞，正对主屋七扇圆弧顶槅扇门；南墙与廊柱用红砖和青砖以一层丁砖一层顺砖的特法砌筑并拼出菱形花格，柱基、柱顶与弧拱线条均由特制砖拼贴成型；廊柱间设铁艺卷花图案栏杆；三楼为歇山式屋顶铺中式传统黑瓦，正脊中间用瓦片拼出五叶宝顶；屋面堂屋位置纵向凸出一间阁楼，朝西湖山墙中间开窗，山墙为粉底白色西式缠枝花纹堆塑；建筑东面和西面外墙被粉刷成黄色抹灰。OSM 轮廓 20.8×18.4 m 为南面主楼（historic=building，无 name）。调研 R2（confidence high）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.7, bay: 2.63, wall: BRICK_MIX, trim: tint(BRICK_MIX, 1.14), base: P.stone, roof: 'xieshan', tile: P.tileDark, rise: 3.4, overhang: 1.3, upturn: 0.55, curve: 0.4, win: WIN.tall, plinth: 0.9, seed: 0.47, cornice: true, ridge: true, column: BRICK_MIX });
      const m = mass(c, s, 20.6, 18.4, 0, 0, 0, 0, c.toRoad, WIN.arcade);
      const front = m.style.front ?? 1;
      arcade(c.g, m.f, front, m.hw, m.hd, m.style, 1.9);
      stepsAt(c, m, front, 1.9, 5.4, 5);
      // 东、西外墙黄色抹灰（带窗）
      const H = m.eave - m.style.plinth;
      for (const face of [0, 2]) {
        const len = faceLen(face, m.hw, m.hd);
        const A = facePoint(face, m.hw, m.hd, 0, 0.05);
        const B = facePoint(face, m.hw, m.hd, len, 0.05);
        const [dx, dz] = faceDir(face);
        const w: [number, number, number, number] = [3.7, m.style.floorH, WIN.tall, 0.51 + face * 0.13];
        quad(c.g, [m.f.p(A[0], m.style.plinth, A[1]), m.f.p(B[0], m.style.plinth, B[1]), m.f.p(B[0], m.eave, B[1]), m.f.p(A[0], m.eave, A[1])], m.f.d(dx, 0, dz), [wallEx(YELLOW_PLASTER, 0, 0, w), wallEx(YELLOW_PLASTER, len, 0, w), wallEx(YELLOW_PLASTER, len, H, w), wallEx(YELLOW_PLASTER, 0, H, w)]);
      }
      // 屋面中央阁楼：山墙朝西湖，粉底白色缠枝花纹堆塑
      const g3 = massIn(c, m, { ...s, storeys: 1, floorH: 2.8, plinth: 0, roof: 'gable', rise: 1.8, overhang: 0.6, upturn: 0, curve: 0.5, ridge: true, win: WIN.arch, bay: 3.2, wall: P.white, trim: P.white, base: P.white, column: P.white }, 7.4, 5.4, m.hw - 3.9, 0, m.eave - 0.6);
      const rel = ex(tint(P.white, 0.88), KIND.trim);
      fbox(c.g, g3.f, g3.hw + 0.06, g3.eave + 0.15, 0, 0.12, 0.45, g3.hd * 1.5, rel);
      fbox(c.g, g3.f, g3.hw + 0.06, g3.eave + 0.85, 0, 0.12, 0.4, g3.hd * 0.9, rel);
      // 正脊五叶宝顶
      c.g.prism(m.f.cx, m.f.y + m.top - 0.25, m.f.cz, 0.5, 0.12, m.f.y + m.top + 0.95, 5, 0, ex([0.2, 0.2, 0.22], KIND.trim), false);
    },
  },
  {
    id: 'gongyeguan',
    name: '第一届西湖博览会工业馆旧址（西湖博览会博物馆）',
    at: [795.3, -2459.8],
    radius: 3,
    basis: '北山街。1928 年 12 月动工、1929 年西博会开幕前落成，为西博会新建场馆中唯一遗存者。总体呈长方形，中央开一天井，俯视如巨大长方形「口」字故称口字厅；平房却比二层楼还高，上部窗户离地约 6 m，室内最低处约 5 m、最高处约 8 m；双层瓦屋面坡屋顶。外观采用当时国际流行的 ART DECO 风格：正立面姜黄色水刷石抹灰墙面配白色横向线脚；中央为倒八角折角门洞，洞口上方为六角倒梯形大面积采光玻璃天窗；门头阶梯状放射状山花，两侧墙体转角有阶梯挑出托块；大门上方悬「西湖博覽會博物館」石匾；门两侧各一细长竖窗，翼墙分布带白窗套的竖长方格窗与横向多格高侧窗；台阶两侧配欧式花瓶柱矮石栏杆。OSM 轮廓 58×35.4 m 为口字厅外框。调研 R2（confidence high）。',
    build(c) {
      const lower = villa({ storeys: 1, floorH: 4.6, bay: 3.6, wall: OCHRE_STUCCO, trim: P.white, base: P.stone, roof: 'none', tile: P.tileDark, win: WIN.tall, plinth: 0.9, seed: 0.21, cornice: false });
      const upper: BlockStyle = { ...lower, floorH: 2.4, plinth: 0, roof: 'hip', rise: 1.7, overhang: 0.55, upturn: 0, curve: 0.5, win: WIN.strip, cornice: true };
      const wing = (w: number, d: number, x: number, z: number, seed: number): void => {
        const lo = mass(c, { ...lower, seed }, w, d, x, z, 0, 0, c.toRoad);
        fbox(c.g, lo.f, 0, lo.eave - 0.14, 0, w + 0.32, 0.28, d + 0.32, ex(P.white, KIND.trim), true);
        mass(c, { ...upper, seed: seed + 0.11 }, w, d, x, z, 0, lo.eave, c.toRoad, undefined, 0.05);
      };
      wing(23.1, 9, -17.55, 13.2, 0.21);
      wing(23.1, 9, 17.55, 13.2, 0.23);
      wing(58.2, 9, 0, -13.2, 0.25);
      wing(9, 17.4, -24.6, 0, 0.27);
      wing(9, 17.4, 24.6, 0, 0.29);
      // 门头：高出翼墙的 Art Deco 门楼
      const pw = 12;
      const pd = 10.5;
      const pz = 13.95;
      const pm = mass(c, { ...lower, win: WIN.none, bay: 3, seed: 0.61 }, pw, pd, 0, pz, 0, 0, c.toRoad);
      fbox(c.g, pm.f, 0, pm.eave - 0.14, 0, pw + 0.32, 0.28, pd + 0.32, ex(P.white, KIND.trim), true);
      const pu = mass(c, { ...upper, win: WIN.none, roof: 'flat', parapet: 0.6, seed: 0.67 }, pw, pd, 0, pz, 0, pm.eave, c.toRoad, undefined, 0.05);
      const front = pm.style.front ?? 2;
      const q1 = frontOf(pm, front, 0);
      const pf = new Frame(q1.x, pm.f.y, q1.z, q1.rot);
      decoPortal(c, pf, 5.2, 4.6, pm.style.plinth, OCHRE_STUCCO);
      for (const sg of [1, -1]) {
        fbox(c.g, pf, sg * 4.4, 1.9, 0.05, 0.8, 2.7, 0.1, ex(P.white, KIND.trim));
        quad(c.g, [pf.p(sg * 4.4 - 0.28, 2.05, 0.11), pf.p(sg * 4.4 + 0.28, 2.05, 0.11), pf.p(sg * 4.4 + 0.28, 4.45, 0.11), pf.p(sg * 4.4 - 0.28, 4.45, 0.11)], pf.d(0, 0, 1), ex([0.1, 0.13, 0.15], KIND.glass, 0.25));
      }
      const q2 = frontOf(pu, front, 0);
      const pf2 = new Frame(q2.x, pu.f.y, q2.z, q2.rot);
      steppedGable(c, pf2, pu.eave, -0.3, [[11.2, 1.0], [7.4, 0.9], [3.6, 0.8]], OCHRE_STUCCO, P.white);
      stepsAt(c, pm, front, 0, 8.4, 5);
      // 台阶两侧花瓶柱矮石栏杆
      const q3 = frontOf(pm, front, 1.5);
      const bf = new Frame(q3.x, pm.f.y + pm.style.plinth, q3.z, q3.rot);
      for (const sg of [1, -1]) {
        fbox(c.g, bf, sg * 5.4, -4, 0, 2.6, 4.0, 0.42, ex(P.stone, KIND.stone));
        for (let i = 0; i < 4; i++) {
          const p = bf.p(sg * 5.4 - 0.9 + i * 0.6, 0, 0);
          c.g.prism(p[0], bf.y, p[2], 0.13, 0.09, bf.y + 0.72, 6, 0, ex(P.stone, KIND.stone), false);
        }
        fbox(c.g, bf, sg * 5.4, 0.72, 0, 2.6, 0.16, 0.4, ex(P.stone, KIND.stone));
      }
    },
  },
  {
    id: 'yuxiuan',
    name: '毓秀庵',
    at: [827.3, -2499.8],
    radius: 3,
    basis: '北山街。三合院式杭州墙门民居（尼姑庵）：主楼两层三开间，白粉墙加深褐色木构门窗，窗棂红漆斑驳；二楼挑出木质走廊并设直棂木栏杆，檐下挂落与牛腿雕花精美；主楼前有石砌台基与栏杆，屋脊留小烟囱，平面呈折角/L 形；左右厢房两层。墙门为白粉墙加红褐色条石基座，中央石构门套上嵌石匾额题「毓秀庵」，门两侧各开一个圆形石雕镂空漏窗，院墙以青瓦双坡出檐压顶并向外跌落。OSM 轮廓 27.6×18.6 m 为院落（含天井，填充率 0.58）。沿街墙门未建在临街一侧：抱青别墅与工业馆轮廓占据其临街前沿与西侧，改为在院东侧建墙门。调研 R2（confidence medium）。',
    build(c) {
      const s = jiangnan({ storeys: 2, floorH: 3.3, bay: 3.1, roof: 'hard-gable', wall: P.white, trim: WOOD_DARK, base: P.stone, win: WIN.lattice, plinth: 0.9, overhang: 1.1, upturn: 0.25, curve: 0.44, seed: 0.29, ridge: true, column: WOOD_DARK });
      const m1 = blockMass(c, 0, s, c.toRoad);
      const m2 = blockMass(c, 1, { ...s, seed: 0.31 }, c.toRoad);
      const front = m1.style.front ?? 0;
      const len = frontLen(m1);
      deckOn(c, m1, front, 2.0);
      balcony(c.g, m1.f, front, m1.hw, m1.hd, len / 2, len - 0.6, m1.style.plinth + m1.style.floorH, 1.3, WOOD_DARK);
      stepsAt(c, m1, front, 2.0, 3.6, 5);
      chimney(c.g, m1.f, m1.hw * 0.45, m1.eave + (m1.top - m1.eave) * 0.4, 0, 1.7, m1.style);
      // 院东侧墙门：白粉墙 + 红褐条石基座 + 石构门套 + 石匾 + 两侧圆漏窗
      const gp = c.frame.p(-14.6, 0, 0);
      const grot = c.frame.rot - Math.PI / 2;
      const gy = c.ground(gp[0], gp[2]);
      stoneGate(c, gp[0], gp[2], grot, 2.4, 3.2, P.stone);
      const tx = Math.cos(grot);
      const tz = -Math.sin(grot);
      for (const sg of [1, -1]) {
        const x0 = gp[0] + tx * sg * 2.0;
        const z0 = gp[2] + tz * sg * 2.0;
        const x1 = gp[0] + tx * sg * 8.6;
        const z1 = gp[2] + tz * sg * 8.6;
        wallLine(c, x0, z0, x1, z1, 3.1, P.white, P.tileDark, gy);
      }
      const wm: Mass = { f: new Frame(gp[0], gy, gp[2], grot), hw: 8.6, hd: 0.21, eave: 3.1, top: 3.1, style: villa() };
      fbox(c.g, wm.f, 0, -2, 0, 17.2, 2.6, 0.52, ex(RED_STONE, KIND.stone));
      roundWindow(c, wm, 2, 3.4, 1.75, 0.55);
      roundWindow(c, wm, 2, 13.8, 1.75, 0.55);
    },
  },
  {
    id: 'shenglu',
    name: '省庐（竹隐庐）',
    at: [895.3, -2534.3],
    radius: 3,
    basis: '北山街36号。砖木结构仿西式建筑，二层五开间进深四间，歇山式屋顶飞檐翘角，铺传统灰瓦；屋脊垂脊戧脊只作简明白底黑线压条，无传统脊兽装饰，山墙极简；主楼屋顶北侧立两根烟囱；底层设宽大走廊，二层原廊道后加窗封闭，但檐下水泥浇筑的中式镂空挂落与原栏杆保留；窗户为带小气窗的木框玻璃窗，水泥浇筑窗楣窗台略凸出墙体；院中三幢楼，中为主楼，左右各设一座角楼，以檐廊与主楼相连，副楼为攒尖式屋顶；外墙与院墙全部用民国初年上海「周福昌」青砖以一顺一丁「梅花丁」卧式排列砌筑，沿北山街南侧院墙有墨绿色琉璃方瓦隔出的窗花配白色窗套、灰色墙脚线与两条简单墙顶线；西侧院墙为全白水泥抹灰；门楼为青砖飞檐翘角式。OSM 轮廓 23.8×16.4 m 对应主楼。调研 R2（confidence high）。',
    build(c) {
      const s = villa({ storeys: 2, floorH: 3.5, bay: 4.72, wall: P.greyBrick, trim: P.white, base: P.stone, roof: 'xieshan', tile: P.tileGrey, rise: 0, overhang: 1.1, upturn: 0.5, curve: 0.42, win: WIN.tall, plinth: 0.9, seed: 0.37, cornice: false, ridge: true, ridgeColor: P.white });
      const m = mass(c, s, 23.6, 16.4, 0, 0, 0, 0, c.toRoad);
      const front = m.style.front ?? 0;
      deckOn(c, m, front, 2.0);
      colonnade(c, m, front, 1.6, 5, { col: P.white, r: 0.22, rail: true });
      stepsAt(c, m, front, 2.0, 5.0, 5);
      // 北侧双烟囱
      for (const sg of [1, -1]) chimney(c.g, m.f, sg * 4.4, m.eave + (m.top - m.eave) * 0.45, m.hd * 0.3, 2.4, m.style);
      // 左右攒尖角楼（贴主楼背面两端）
      const ts = villa({ storeys: 2, floorH: 3.2, bay: 2.7, wall: P.greyBrick, trim: P.white, base: P.stone, roof: 'pyramid', tile: P.tileGrey, rise: 0, overhang: 0.8, upturn: 0.5, curve: 0.4, win: WIN.tall, plinth: 0.9, seed: 0.39, cornice: false });
      for (const sg of [1, -1]) {
        const p = c.frame.p(sg * 9.4, 0, m.hd + 2.9);
        massAt(c, p[0], p[2], c.frame.rot, 5.4, 5.4, { ...ts, seed: 0.39 + sg * 0.03 }, { y: c.y, found: 9, toward: c.toRoad });
      }
      // 沿街梅花丁青砖院墙 + 墨绿琉璃漏窗 + 青砖飞檐门楼
      const q = frontOf(m, front, 4.4);
      const gy = c.ground(q.x, q.z);
      const tx = Math.cos(q.rot);
      const tz = -Math.sin(q.rot);
      for (const sg of [1, -1]) {
        for (let k = 0; k < 3; k++) {
          const x0 = q.x + tx * sg * (2.9 + k * 4.2);
          const z0 = q.z + tz * sg * (2.9 + k * 4.2);
          const x1 = q.x + tx * sg * (2.9 + (k + 1) * 4.2);
          const z1 = q.z + tz * sg * (2.9 + (k + 1) * 4.2);
          const y = c.ground((x0 + x1) / 2, (z0 + z1) / 2);
          wallLine(c, x0, z0, x1, z1, 2.8, P.greyBrick, P.tileDark, y);
          wallWindows(c, x0, z0, x1, z1, 1, 1.35, 1.0, y);
        }
      }
      const gf = new Frame(q.x, gy, q.z, q.rot);
      const ge = plainWall(P.greyBrick, 0, 2);
      for (const sg of [1, -1]) fbox(c.g, gf, sg * 2.2, -2, 0, 1.0, 5.6, 1.0, ge);
      fbox(c.g, gf, 0, 3.0, 0, 5.4, 0.6, 1.0, ge);
      quad(c.g, [gf.p(-1.7, 0, 0.12), gf.p(1.7, 0, 0.12), gf.p(1.7, 3.0, 0.12), gf.p(-1.7, 3.0, 0.12)], gf.d(0, 0, 1), ex([0.13, 0.11, 0.1], KIND.glass, 0.15));
      const gs = jiangnan({ storeys: 1, floorH: 0.5, bay: 3, roof: 'xieshan', wall: P.greyBrick, trim: P.greyBrick, base: P.greyBrick, tile: P.tileGrey, rise: 1.1, overhang: 1.0, upturn: 0.75, curve: 0.36, win: WIN.none, plinth: 3.6, seed: 0.5, ridge: true });
      block(c.g, new Frame(q.x, gy, q.z, q.rot), 2.9, 1.2, gs, 0);
    },
  },
  {
    id: 'hupantushuguan',
    name: '湖畔图书馆（私人，现浙江书房）',
    at: [941.9, -2583.9],
    radius: 3,
    basis: '北山街与葛岭路之间的山坡上，原智果禅寺旧址（曾有参寥泉），后为浙江中医专门学校，今为浙江书房。两层折角（L 形）体量：墙面大面积纯白涂料抹灰，底部一圈深灰色石材勒脚基座；中式坡屋顶覆深灰青瓦并出挑；一层顶部向外退进形成二层外廊及屋顶露台，露台四周为通长白色矮栏墙，其上均匀镶嵌镂空中式菱形几何花格，露台挑檐下带水平叠涩线脚；门头正中挂深色木匾，入口为内凹矩形门斗配深色木门；一层门侧开大尺寸通高竖向矩形落地玻璃窗。OSM 轮廓 21.6×17.2 m 为主体块。调研 R2（confidence medium）。',
    build(c) {
      const s = jiangnan({ storeys: 1, floorH: 3.9, bay: 3.3, roof: 'none', wall: P.white, trim: P.white, base: P.stoneDark, win: WIN.tall, plinth: 0.8, overhang: 0.9, upturn: 0.3, curve: 0.4, seed: 0.43, cornice: true, column: P.white });
      const m1 = blockMass(c, 0, s, c.toRoad);
      const m2 = blockMass(c, 1, { ...s, roof: 'xieshan', rise: 0, upturn: 0.45, curve: 0.38, ridge: true, win: WIN.lattice, seed: 0.45 }, c.toRoad);
      roofTerrace(c, m1, P.white, 0.9);
      // 露台栏墙上的菱形花格
      const n = 9;
      const yA = m1.eave + 0.65;
      const e = ex([0.12, 0.14, 0.13], KIND.glass);
      for (let i = 0; i < n; i++) {
        const x = -m1.hw + ((i + 0.5) * 2 * m1.hw) / n;
        for (const sz of [1, -1]) {
          const z = sz * (m1.hd + 0.03);
          const d = m1.f.d(0, 0, sz);
          tri(c.g, [m1.f.p(x, yA + 0.3, z), m1.f.p(x + 0.5, yA, z), m1.f.p(x, yA - 0.3, z)], d, e);
          tri(c.g, [m1.f.p(x, yA + 0.3, z), m1.f.p(x, yA - 0.3, z), m1.f.p(x - 0.5, yA, z)], d, e);
        }
      }
      massIn(c, m1, { ...s, storeys: 1, floorH: 3.3, plinth: 0, roof: 'xieshan', rise: 0, overhang: 0.9, upturn: 0.45, curve: 0.38, ridge: true, win: WIN.lattice, bay: 3.3 }, 13.6, 6.6, -1.2, 0.6, m1.eave + 0.2);
      // 门头木匾与内凹门斗
      const front = m1.style.front ?? 0;
      const q = frontOf(m1, front, 0.06, 3.3);
      const df = new Frame(q.x, m1.f.y, q.z, q.rot);
      quad(c.g, [df.p(-1.1, m1.style.plinth, 0), df.p(1.1, m1.style.plinth, 0), df.p(1.1, m1.style.plinth + 2.7, 0), df.p(-1.1, m1.style.plinth + 2.7, 0)], df.d(0, 0, 1), ex(P.wood, KIND.glass, 0.2));
      fbox(c.g, df, 0, m1.style.plinth + 2.95, 0.04, 2.4, 0.6, 0.1, ex([0.16, 0.1, 0.07], KIND.trim));
    },
  },
  {
    id: 'haiyanguan',
    name: '海盐馆',
    at: [965.2, -2571.5],
    radius: 3,
    basis: '北山街35号。砖木结构中式老屋，建筑面积 345.84 m² 共 14 间房（两层半），另有 5 间平房 116 m²；红木框玻璃窗、白粉墙、黛色砖瓦、高低错落的屋檐；左侧山墙上部设一樘大型半圆拱券窗，顶部阁楼为横向长条窗；庭院西南角有北山街唯一的一口四眼老井。沿街院墙白粉墙身、灰瓦压顶、深灰色踢脚线，墙中段等距开长方形镂空琉璃瓦格栅漏窗（绿色琉璃）；院墙中段设高出墙面的中式门牌楼，双开涂黑漆铜门，门楣悬金底黑字「海盐馆」匾额。OSM 轮廓 50×23 m 为 13 点多边形（填充率 0.64），含主楼与平房。调研 R2（confidence high）。',
    build(c) {
      const s = jiangnan({ storeys: 2, floorH: 3.3, bay: 3.2, roof: 'none', wall: P.white, trim: WOOD_DARK, base: P.stone, win: WIN.lattice, plinth: 0.7, overhang: 1.0, upturn: 0.25, curve: 0.44, seed: 0.53, ridge: true, column: WOOD_DARK });
      const m1 = blockMass(c, 0, s, c.toRoad);
      const m2 = blockMass(c, 1, { ...s, storeys: 1, floorH: 3.4, roof: 'hard-gable', seed: 0.57 }, c.toRoad);
      const m3 = blockMass(c, 2, { ...s, storeys: 1, floorH: 3.4, roof: 'hard-gable', seed: 0.59 }, c.toRoad);
      // 主楼阁楼（横向长条窗）+ 左侧山墙半圆拱券窗
      const at = massIn(c, m1, { ...s, storeys: 1, floorH: 2.6, plinth: 0, roof: 'hard-gable', win: WIN.strip, bay: 3.2, seed: 0.61 }, m1.hw * 2, m1.hd * 2, 0, 0, m1.eave, 0.05);
      fbox(c.g, m1.f, 0, m1.eave - 0.12, 0, m1.hw * 2 + 0.3, 0.24, m1.hd * 2 + 0.3, ex(P.white, KIND.trim), true);
      const gx = -(at.hw + 0.06);
      const cy = 0.55;
      const r = 1.9;
      const n = 10;
      const ge = ex([0.1, 0.12, 0.14], KIND.glass, 0.25);
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI;
        const a1 = ((i + 1) / n) * Math.PI;
        tri(c.g, [at.f.p(gx, cy, 0), at.f.p(gx, cy + Math.sin(a0) * r, Math.cos(a0) * r), at.f.p(gx, cy + Math.sin(a1) * r, Math.cos(a1) * r)], at.f.d(-1, 0, 0), ge);
      }
      quad(c.g, [at.f.p(gx, cy - 1.4, -r), at.f.p(gx, cy - 1.4, r), at.f.p(gx, cy, r), at.f.p(gx, cy, -r)], at.f.d(-1, 0, 0), ge);
      // 沿街院墙 + 绿釉漏窗 + 门牌楼
      const wz = 12.6;
      const wp = c.frame.p(0, 0, wz);
      const wy = c.ground(wp[0], wp[2]);
      for (const sg of [1, -1]) {
        for (let k = 0; k < 4; k++) {
          const a = c.frame.p(sg * (2.6 + k * 6.4), 0, wz);
          const b = c.frame.p(sg * (2.6 + (k + 1) * 6.4), 0, wz);
          const y = c.ground((a[0] + b[0]) / 2, (a[2] + b[2]) / 2);
          wallLine(c, a[0], a[2], b[0], b[2], 2.9, P.white, P.tileDark, y);
          wallWindows(c, a[0], a[2], b[0], b[2], 2, 1.35, 0.95, y);
        }
      }
      const wf = new Frame(wp[0], wy, wp[2], c.frame.rot);
      const we = plainWall(P.white, 0, 2);
      for (const sg of [1, -1]) fbox(c.g, wf, sg * 2.2, -2, 0, 0.9, 6.0, 0.9, we);
      fbox(c.g, wf, 0, 3.3, 0, 5.3, 0.7, 0.9, we);
      quad(c.g, [wf.p(-1.75, 0, 0.12), wf.p(1.75, 0, 0.12), wf.p(1.75, 3.3, 0.12), wf.p(-1.75, 3.3, 0.12)], wf.d(0, 0, 1), ex([0.07, 0.07, 0.07], KIND.glass, 0.1));
      fbox(c.g, wf, 0, 3.55, 0.48, 2.6, 0.5, 0.06, ex([0.8, 0.62, 0.2], KIND.trim, 0.3));
      const ws = jiangnan({ storeys: 1, floorH: 0.5, bay: 3, roof: 'xieshan', wall: P.white, trim: P.white, base: P.white, tile: P.tileDark, rise: 1.0, overhang: 0.9, upturn: 0.7, curve: 0.36, win: WIN.none, plinth: 4.0, seed: 0.5, ridge: true });
      block(c.g, new Frame(wp[0], wy, wp[2], c.frame.rot), 3.0, 1.0, ws, 0);
    },
  },
];

export const NAMED: NamedSpec[] = [...R3, ...R4, ...R1, ...R2];

