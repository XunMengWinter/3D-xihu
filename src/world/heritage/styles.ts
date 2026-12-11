// 无名建筑的统一造型：按所在分区给出民国别墅风（北山街北侧山坡）或江南风（孤山 / 白堤 / 北山街南侧）。
// 只决定"形制类别"，具体每栋由 OSM 轮廓分解出的体块决定尺寸；带名建筑见 specs.ts。
import { P, WIN, tint } from './kit';
import type { BlockStyle, RGB, RoofKind } from './kit';
import type { Zone } from './zone';

export interface AutoExtras {
  chimney: boolean;
  dormers: number;
  porch: boolean;
  balcony: boolean;
}

export interface AutoResult {
  style: BlockStyle;
  /** 正面（朝南立面）的窗格样式。 */
  winFront: number;
  extras: AutoExtras;
}

function pick<T>(items: [T, number][], r: number): T {
  let total = 0;
  for (const [, w] of items) total += w;
  let acc = 0;
  for (const [v, w] of items) {
    acc += w / total;
    if (r < acc) return v;
  }
  return items[items.length - 1][0];
}

/** seed ∈ [0,1)；k 为第几个随机量。 */
function rnd(seed: number, k: number): number {
  const v = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

export function autoStyle(zone: Zone, area: number, seed: number, longSide: number): AutoResult {
  const r = (k: number): number => rnd(seed, k);
  const s: BlockStyle = {
    storeys: 2,
    floorH: 3.4,
    bay: 3.4,
    win: WIN.tall,
    wall: P.white,
    trim: P.white,
    base: P.stone,
    roof: 'hip',
    tile: P.tileDark,
    rise: 0,
    overhang: 0.6,
    upturn: 0,
    curve: 0.5,
    plinth: 0.6,
    seed,
  };
  const extras: AutoExtras = { chimney: false, dormers: 0, porch: false, balcony: false };
  let winFront: number = WIN.tall;

  if (zone === 'beishan-n') {
    // 民国别墅：青砖 / 抹灰墙，坡屋顶或平顶女儿墙，竖长窗或拱券窗
    s.storeys = area < 90 ? 1 : area > 420 && r(1) > 0.55 ? 3 : 2;
    s.floorH = 3.3 + r(2) * 0.4;
    s.bay = 3.0 + r(3) * 0.8;
    s.wall = pick<RGB>([[P.greyBrick, 0.3], [P.cream, 0.24], [P.white, 0.2], [P.stucco, 0.16], [P.redBrick, 0.1]], r(4));
    const brick = s.wall === P.greyBrick || s.wall === P.redBrick;
    s.trim = brick ? P.white : tint(s.wall, 1.06);
    s.roof = pick<RoofKind>([['hip', 0.34], ['gable', 0.28], ['flat', 0.24], ['hard-gable', 0.14]], r(5));
    s.tile = pick<RGB>([[P.tileDark, 0.5], [P.tileRed, 0.28], [P.tileGrey, 0.22]], r(6));
    s.win = pick<number>([[WIN.tall, 0.62], [WIN.arch, 0.26], [WIN.square, 0.12]], r(7));
    winFront = s.win;
    s.overhang = s.roof === 'flat' ? 0 : 0.55;
    s.upturn = 0;
    s.curve = 0.5;
    s.plinth = 0.5 + r(8) * 0.5;
    s.parapet = 0.9 + r(9) * 0.3;
    s.cornice = true;
    extras.chimney = s.roof !== 'flat' && r(10) > 0.35;
    extras.dormers = (s.roof === 'hip' || s.roof === 'gable') && longSide > 11 && r(11) > 0.45 ? Math.min(3, Math.floor(longSide / 6)) : 0;
    extras.porch = r(12) > 0.5;
    extras.balcony = s.storeys >= 2 && r(13) < 0.4;
  } else {
    // 江南风：白粉墙 / 青砖墙，黛瓦坡屋顶（歇山 / 四坡 / 硬山），花格窗
    s.storeys = area < 110 ? 1 : area > 380 && r(1) > 0.6 ? 2 : r(1) > 0.35 ? 2 : 1;
    s.floorH = 3.5 + r(2) * 0.4;
    s.bay = 3.3 + r(3) * 0.7;
    s.wall = pick<RGB>([[P.white, 0.55], [P.greyBrick, 0.2], [P.cream, 0.15], [P.stucco, 0.1]], r(4));
    s.trim = tint(s.wall, 0.92);
    s.roof =
      area > 300
        ? pick<RoofKind>([['xieshan', 0.6], ['hip', 0.3], ['flat', 0.1]], r(5))
        : area > 120
          ? pick<RoofKind>([['hip', 0.45], ['xieshan', 0.25], ['hard-gable', 0.2], ['gable', 0.1]], r(5))
          : pick<RoofKind>([['hard-gable', 0.5], ['gable', 0.3], ['hip', 0.2]], r(5));
    s.tile = pick<RGB>([[P.tileDark, 0.8], [P.tileGreen, 0.1], [P.tileGrey, 0.1]], r(6));
    // 正面为花格门窗，山墙 / 侧墙以素墙为主，偶开小漏窗
    s.win = pick<number>([[WIN.none, 0.5], [WIN.square, 0.3], [WIN.tall, 0.2]], r(7));
    winFront = WIN.lattice;
    s.overhang = s.roof === 'flat' ? 0 : 0.8 + r(8) * 0.4;
    s.upturn = s.roof === 'flat' ? 0 : 0.3 + r(9) * 0.25;
    s.curve = 0.38;
    s.ridge = s.roof !== 'flat';
    s.plinth = 0.5 + r(10) * 0.4;
    s.parapet = 0.9;
    s.cornice = false;
  }
  return { style: s, winFront, extras };
}
