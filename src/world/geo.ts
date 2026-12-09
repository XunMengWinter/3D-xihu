import * as THREE from 'three';

export type V3 = [number, number, number];
export type Extras = Record<string, number | number[]>;

/** 轻量几何累加器：索引三角形 + 平面法线 + 若干自定义顶点属性。 */
export class Geo {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly idx: number[] = [];
  private readonly extra = new Map<string, { size: number; data: number[] }>();

  constructor(extras: Record<string, number> = {}) {
    for (const k of Object.keys(extras)) this.extra.set(k, { size: extras[k], data: [] });
  }

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, ex?: Extras): number {
    const i = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    for (const [k, e] of this.extra) {
      const val = ex ? ex[k] : undefined;
      if (val === undefined) for (let c = 0; c < e.size; c++) e.data.push(0);
      else if (typeof val === 'number') for (let c = 0; c < e.size; c++) e.data.push(val);
      else for (let c = 0; c < e.size; c++) e.data.push(val[c] ?? 0);
    }
    return i;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  /** 平面四边形，p0→p1→p2→p3 从正面看为逆时针。 */
  quadFlat(p0: V3, p1: V3, p2: V3, p3: V3, ex?: Extras): void {
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p3[0] - p0[0];
    const vy = p3[1] - p0[1];
    const vz = p3[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const a = this.v(p0[0], p0[1], p0[2], nx, ny, nz, ex);
    const b = this.v(p1[0], p1[1], p1[2], nx, ny, nz, ex);
    const c = this.v(p2[0], p2[1], p2[2], nx, ny, nz, ex);
    const d = this.v(p3[0], p3[1], p3[2], nx, ny, nz, ex);
    this.quad(a, b, c, d);
  }

  triFlat(p0: V3, p1: V3, p2: V3, ex?: Extras): void {
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0];
    const vy = p2[1] - p0[1];
    const vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const a = this.v(p0[0], p0[1], p0[2], nx, ny, nz, ex);
    const b = this.v(p1[0], p1[1], p1[2], nx, ny, nz, ex);
    const c = this.v(p2[0], p2[1], p2[2], nx, ny, nz, ex);
    this.tri(a, b, c);
  }

  /** 绕 Y 轴旋转的盒子（中心 cx,cz；底面 y0；尺寸 sx,sy,sz）。 */
  box(cx: number, y0: number, cz: number, sx: number, sy: number, sz: number, rot = 0, ex?: Extras, bottom = false): void {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const hx = sx / 2;
    const hz = sz / 2;
    const y1 = y0 + sy;
    const P = (lx: number, y: number, lz: number): V3 => [cx + lx * c + lz * s, y, cz - lx * s + lz * c];
    this.quadFlat(P(-hx, y1, -hz), P(-hx, y1, hz), P(hx, y1, hz), P(hx, y1, -hz), ex);
    if (bottom) this.quadFlat(P(-hx, y0, -hz), P(hx, y0, -hz), P(hx, y0, hz), P(-hx, y0, hz), ex);
    this.quadFlat(P(hx, y0, hz), P(hx, y0, -hz), P(hx, y1, -hz), P(hx, y1, hz), ex);
    this.quadFlat(P(-hx, y0, -hz), P(-hx, y0, hz), P(-hx, y1, hz), P(-hx, y1, -hz), ex);
    this.quadFlat(P(-hx, y0, hz), P(hx, y0, hz), P(hx, y1, hz), P(-hx, y1, hz), ex);
    this.quadFlat(P(hx, y0, -hz), P(-hx, y0, -hz), P(-hx, y1, -hz), P(hx, y1, -hz), ex);
  }

  /** 竖直棱柱（n 边），底面 y0、顶面 y1，可选上下收分。 */
  prism(cx: number, y0: number, cz: number, r0: number, r1: number, y1: number, n: number, rot = 0, ex?: Extras, cap = true): void {
    for (let i = 0; i < n; i++) {
      const a0 = rot + (i / n) * Math.PI * 2;
      const a1 = rot + ((i + 1) / n) * Math.PI * 2;
      const p0: V3 = [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0];
      const p1: V3 = [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0];
      const p2: V3 = [cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1];
      const p3: V3 = [cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1];
      this.quadFlat(p0, p3, p2, p1, ex);
      if (cap && r1 > 0.01) this.triFlat([cx, y1, cz], p2, p3, ex);
    }
  }

  /** 把另一个累加器按矩阵变换后并入（法线按法线矩阵变换）。 */
  append(other: Geo, m: THREE.Matrix4): void {
    const base = this.vertexCount;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < other.pos.length; i += 3) {
      p.set(other.pos[i], other.pos[i + 1], other.pos[i + 2]).applyMatrix4(m);
      n.set(other.nor[i], other.nor[i + 1], other.nor[i + 2]).applyMatrix3(nm).normalize();
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
    }
    for (const [k, e] of this.extra) {
      const src = other.extra.get(k);
      const dst = e.data;
      if (!src) for (let i = 0; i < other.vertexCount * e.size; i++) dst.push(0);
      else for (let i = 0; i < src.data.length; i++) dst.push(src.data[i]);
    }
    for (let i = 0; i < other.idx.length; i++) this.idx.push(base + other.idx[i]);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    for (const [k, e] of this.extra) g.setAttribute(k, new THREE.Float32BufferAttribute(e.data, e.size));
    g.setIndex(new THREE.BufferAttribute(this.vertexCount > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** 绕 Y 旋转 + 平移 + 等比缩放的矩阵。 */
export function xform(x: number, y: number, z: number, rot = 0, scale = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot), new THREE.Vector3(scale, scale, scale));
}
