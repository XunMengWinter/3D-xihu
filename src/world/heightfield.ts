import { W, HALF, COARSE_CELL, CS } from '../config';
import type { WorldData } from '../data/loader';

function sampleGrid(arr: Int16Array, w: number, h: number, fx: number, fz: number, stride: number): number {
  const x = Math.min(w - 1, Math.max(0, fx));
  const z = Math.min(h - 1, Math.max(0, fz));
  const cellsX = Math.ceil((w - 1) / stride) - 1;
  const cellsZ = Math.ceil((h - 1) / stride) - 1;
  const cx = Math.min(cellsX, Math.floor(x / stride));
  const cz = Math.min(cellsZ, Math.floor(z / stride));
  const i = cx * stride;
  const j = cz * stride;
  const i2 = Math.min(i + stride, w - 1);
  const j2 = Math.min(j + stride, h - 1);
  const tx = (x - i) / (i2 - i);
  const tz = (z - j) / (j2 - j);
  const a = arr[j * w + i];
  const b = arr[j * w + i2];
  const c = arr[j2 * w + i];
  const d = arr[j2 * w + i2];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}

/** 地形高度查询：盆地内查细网格补丁，外部查粗网格（与渲染网格一致）。 */
export class HeightField {
  readonly waterLevel: number;
  private readonly terrain: Int16Array;
  private readonly patch: Int16Array;
  private readonly pw: number;
  private readonly ph: number;
  private readonly px0: number;
  private readonly pz0: number;
  private readonly px1: number;
  private readonly pz1: number;
  private readonly pcell: number;
  private readonly sdf: Uint8Array;
  private readonly sdfSize: number;
  private readonly sdfRange: number;

  constructor(data: WorldData) {
    const p = data.meta.patch;
    this.waterLevel = data.meta.waterLevel;
    this.terrain = data.terrain;
    this.patch = data.patch;
    this.pw = p.w;
    this.ph = p.h;
    this.px0 = p.x0;
    this.pz0 = p.z0;
    this.px1 = p.x1;
    this.pz1 = p.z1;
    this.pcell = p.cell;
    this.sdf = data.sdf;
    this.sdfSize = data.sdfSize;
    this.sdfRange = data.meta.sdf.range;
  }

  heightAt(x: number, z: number): number {
    if (x >= this.px0 && x <= this.px1 && z >= this.pz0 && z <= this.pz1) {
      return sampleGrid(this.patch, this.pw, this.ph, (x - this.px0) / this.pcell, (z - this.pz0) / this.pcell, 1) * 0.1;
    }
    const fx = Math.min(CS, Math.max(0, (x + HALF) / COARSE_CELL));
    const fz = Math.min(CS, Math.max(0, (z + HALF) / COARSE_CELL));
    return sampleGrid(this.terrain, W.terrainN, W.terrainN, fx * 2, fz * 2, 2) * 0.1;
  }

  /** 地面或水面（取高者）。 */
  groundAt(x: number, z: number): number {
    return Math.max(this.heightAt(x, z), this.waterLevel);
  }

  inBasin(x: number, z: number): boolean {
    return x >= this.px0 && x <= this.px1 && z >= this.pz0 && z <= this.pz1;
  }

  /** 到水体的带符号距离（米，陆地为正）；仅在盆地内有意义。 */
  sdfAt(x: number, z: number): number {
    if (!this.inBasin(x, z)) return 1000;
    const u = ((x - this.px0) / (this.px1 - this.px0)) * this.sdfSize - 0.5;
    const v = ((z - this.pz0) / (this.pz1 - this.pz0)) * this.sdfSize - 0.5;
    const n = this.sdfSize;
    const i = Math.min(n - 2, Math.max(0, Math.floor(u)));
    const j = Math.min(n - 2, Math.max(0, Math.floor(v)));
    const tx = Math.min(1, Math.max(0, u - i));
    const tz = Math.min(1, Math.max(0, v - j));
    const s = this.sdf;
    const a = s[j * n + i];
    const b = s[j * n + i + 1];
    const c = s[(j + 1) * n + i];
    const d = s[(j + 1) * n + i + 1];
    return ((a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz) / 255 - 0.5) * 2 * this.sdfRange;
  }
}
