// 历史建筑的几何基础：最小面积外接矩形、点在多边形内判定、把任意轮廓分解为若干矩形体块。

/** 最小面积外接矩形：ax/az 为长轴单位向量，la/lb 为半长与半宽。 */
export interface Obb {
  cx: number;
  cz: number;
  ax: number;
  az: number;
  la: number;
  lb: number;
  area: number;
}

/** 矩形体块：局部 x 轴沿 (cos rot, -sin rot)，hw/hd 为沿局部 x / z 的半长。 */
export interface Block {
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  rot: number;
  /** 是否沿局部 z 方向更长（屋脊走向由较长边决定）。 */
  longZ: boolean;
}

export function minAreaObb(pts: ArrayLike<number>, n: number): Obb | null {
  let best: Obb | null = null;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let ax = pts[j * 2] - pts[i * 2];
    let az = pts[j * 2 + 1] - pts[i * 2 + 1];
    const l = Math.hypot(ax, az);
    if (l < 0.05) continue;
    ax /= l;
    az /= l;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const u = pts[k * 2] * ax + pts[k * 2 + 1] * az;
      const v = -pts[k * 2] * az + pts[k * 2 + 1] * ax;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const cu = (u0 + u1) / 2;
      const cv = (v0 + v1) / 2;
      best = { cx: cu * ax - cv * az, cz: cu * az + cv * ax, ax, az, la: (u1 - u0) / 2, lb: (v1 - v0) / 2, area };
    }
  }
  return best;
}

export function pointInPoly(x: number, z: number, pts: ArrayLike<number>, n: number): boolean {
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2];
    const zi = pts[i * 2 + 1];
    const xj = pts[j * 2];
    const zj = pts[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function polyArea(pts: ArrayLike<number>, n: number): number {
  let a = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
  }
  return Math.abs(a) / 2;
}

/** 去掉首尾重复点后的顶点数。 */
export function ringCount(pts: ArrayLike<number>): number {
  let n = pts.length / 2;
  if (n >= 2 && Math.hypot(pts[0] - pts[(n - 1) * 2], pts[1] - pts[(n - 1) * 2 + 1]) < 0.2) n--;
  return n;
}

interface Grid {
  nu: number;
  nv: number;
  du: number;
  dv: number;
  cells: Uint8Array;
  total: number;
}

/** 二值矩阵中全 1 的最大矩形（直方图法）。返回 [i0, i1, j0, j1]（含端点）与面积（格子数）。 */
function largestRect(grid: Grid): [number, number, number, number, number] {
  const { nu, nv, cells } = grid;
  const h = new Int32Array(nu);
  const stack: number[] = [];
  let best = 0;
  let bi0 = 0;
  let bi1 = -1;
  let bj0 = 0;
  let bj1 = -1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) h[i] = cells[j * nu + i] ? h[i] + 1 : 0;
    stack.length = 0;
    for (let i = 0; i <= nu; i++) {
      const cur = i < nu ? h[i] : 0;
      while (stack.length && h[stack[stack.length - 1]] >= cur) {
        const top = stack.pop()!;
        const height = h[top];
        const left = stack.length ? stack[stack.length - 1] + 1 : 0;
        const width = i - left;
        const area = height * width;
        if (area > best) {
          best = area;
          bi0 = left;
          bi1 = i - 1;
          bj1 = j;
          bj0 = j - height + 1;
        }
      }
      stack.push(i);
    }
  }
  return [bi0, bi1, bj0, bj1, best];
}

/**
 * 把轮廓分解为若干矩形体块：在外接矩形坐标系里以 cell 米栅格化，
 * 贪心抽取面积最大的内接矩形直到覆盖率达到阈值。矩形不重叠，按面积从大到小返回。
 */
export function coverBlocks(pts: ArrayLike<number>, n: number, obb: Obb, maxBlocks = 8, cell = 0.5): { blocks: Block[]; coverage: number } {
  const bx = -obb.az;
  const bz = obb.ax;
  const nu = Math.max(1, Math.round((obb.la * 2) / cell));
  const nv = Math.max(1, Math.round((obb.lb * 2) / cell));
  const du = (obb.la * 2) / nu;
  const dv = (obb.lb * 2) / nv;
  const cells = new Uint8Array(nu * nv);
  let total = 0;
  for (let j = 0; j < nv; j++) {
    const v = -obb.lb + (j + 0.5) * dv;
    for (let i = 0; i < nu; i++) {
      const u = -obb.la + (i + 0.5) * du;
      if (pointInPoly(obb.cx + obb.ax * u + bx * v, obb.cz + obb.az * u + bz * v, pts, n)) {
        cells[j * nu + i] = 1;
        total++;
      }
    }
  }
  const grid: Grid = { nu, nv, du, dv, cells, total };
  const blocks: Block[] = [];
  let covered = 0;
  if (!total) return { blocks, coverage: 0 };
  const rot = Math.atan2(-obb.az, obb.ax);
  // 剩余面积不足 5% 或剩下的只是窄条时停止，避免边缘栅格化误差产生无意义的小体块
  const minArea = Math.max(3, 0.05 * total * du * dv);
  while (blocks.length < maxBlocks && covered / total < 0.97) {
    const [i0, i1, j0, j1, area] = largestRect(grid);
    if (area * du * dv < minArea || Math.min(i1 - i0 + 1, j1 - j0 + 1) * Math.min(du, dv) < 1.2) break;
    if (area * du * dv < 3) break;
    const u = -obb.la + ((i0 + i1 + 1) / 2) * du;
    const v = -obb.lb + ((j0 + j1 + 1) / 2) * dv;
    const hw = ((i1 - i0 + 1) * du) / 2;
    const hd = ((j1 - j0 + 1) * dv) / 2;
    blocks.push({ cx: obb.cx + obb.ax * u + bx * v, cz: obb.cz + obb.az * u + bz * v, hw, hd, rot, longZ: hd > hw });
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cells[j * nu + i] = 0;
    covered += area;
  }
  blocks.sort((a, b) => b.hw * b.hd - a.hw * a.hd);
  return { blocks, coverage: covered / total };
}
