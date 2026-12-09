// 数据烘焙：OSM XML + SRTM → public/data/*（运行时零外部依赖）。
// 用法：node scripts/bake.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { W, CACHE, OUT, HALF, CELL, COARSE_CELL, M_PER_DEG_LON, project } from './world.mjs';
import { clamp, smoothstep, lerp, ringArea, pointInRing, distToRing, stitchRings, edt, fineHeight, bilinear, ROAD_CLASSES, roadClass, buildingSpec, hash01, fbm } from './lib.mjs';
import { LANDMARKS, FEATURED } from './landmarks.mjs';

const t0 = Date.now();
const log = (...a) => console.log('[' + ((Date.now() - t0) / 1000).toFixed(1) + 's]', ...a);
fs.mkdirSync(OUT, { recursive: true });
const CS = W.coarseSegments;
const N = W.terrainN;

// ───────────────────────── 1. 解析 OSM ─────────────────────────
function parseTags(s) {
  const o = {};
  for (const g of s.matchAll(/<tag k="([^"]*)" v="([^"]*)"\/>/g)) o[g[1]] = g[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return o;
}
function parseOsm() {
  const dir = path.join(CACHE, 'osm');
  const nodes = new Map();
  const ways = new Map();
  const rels = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.xml')).sort()) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of t.matchAll(/<node id="(\d+)"[^>]*? lat="([-\d.]+)" lon="([-\d.]+)"[^>]*?(\/>|>)/g)) {
      const tags = m[4] === '>' ? parseTags(t.slice(m.index, t.indexOf('</node>', m.index))) : null;
      nodes.set(m[1], { lat: +m[2], lon: +m[3], tags });
    }
    for (const m of t.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
      ways.set(m[1], { nd: [...m[2].matchAll(/<nd ref="(\d+)"/g)].map((x) => x[1]), tags: parseTags(m[2]) });
    }
    for (const m of t.matchAll(/<relation id="(\d+)"[^>]*>([\s\S]*?)<\/relation>/g)) {
      rels.set(m[1], {
        members: [...m[2].matchAll(/<member type="(\w+)" ref="(\d+)" role="([^"]*)"/g)].map((x) => ({ type: x[1], ref: x[2], role: x[3] })),
        tags: parseTags(m[2]),
      });
    }
  }
  return { nodes, ways, rels };
}
const { nodes, ways, rels } = parseOsm();
log('OSM parsed:', nodes.size, 'nodes,', ways.size, 'ways,', rels.size, 'relations');

// ───────────────────────── 2. 几何工具 ─────────────────────────
function ptsOf(nd) {
  const out = [];
  for (const id of nd) {
    const n = nodes.get(id);
    if (!n) return null;
    out.push(project(n.lat, n.lon));
  }
  return out;
}
function memberRings(rel, role) {
  const ids = rel.members.filter((m) => m.type === 'way' && (role === 'inner' ? m.role === 'inner' : m.role !== 'inner')).map((m) => m.ref);
  const out = [];
  let open = 0;
  for (const r of stitchRings(ids.map((id) => ways.get(id)?.nd))) {
    const p = r.closed ? ptsOf(r.nd) : null;
    if (!p || Math.abs(ringArea(p)) <= 4) {
      open++;
      continue;
    }
    out.push(p);
  }
  if (open) log('  warn:', open, 'unclosed ring(s) in relation', rel.tags.name || rel.id);
  return out;
}
function assemble(outers, inners) {
  const polys = outers.map((o) => [o]);
  let orphan = 0;
  for (const inn of inners) {
    const host = polys.find((p) => pointInRing(inn[0][0], inn[0][1], p[0]));
    if (host) host.push(inn);
    else orphan++;
  }
  if (orphan) log('  warn:', orphan, 'orphan inner ring(s)');
  return polys;
}
function polysFromRel(rel) {
  return assemble(memberRings(rel, 'outer'), memberRings(rel, 'inner'));
}
function closedWays(test) {
  const out = [];
  for (const [id, w] of ways) {
    if (!test(w.tags, id)) continue;
    if (w.nd.length < 4 || w.nd[0] !== w.nd[w.nd.length - 1]) continue;
    const p = ptsOf(w.nd);
    if (p && Math.abs(ringArea(p)) > 4) out.push({ id, pts: p, tags: w.tags });
  }
  return out;
}
function segIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const o = (px, pz, qx, qz, rx, rz) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const d1 = o(ax, az, bx, bz, cx, cz);
  const d2 = o(ax, az, bx, bz, dx, dz);
  const d3 = o(cx, cz, dx, dz, ax, az);
  const d4 = o(cx, cz, dx, dz, bx, bz);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
/** 环与轴对齐矩形是否真正相交（包围盒相交不算）。 */
function ringIntersectsRect(r, x0, z0, x1, z1) {
  const n = r.length;
  for (let i = 0; i < n; i++) {
    const x = r[i][0];
    const z = r[i][1];
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return true;
  }
  if (pointInRing(x0, z0, r) || pointInRing(x1, z0, r) || pointInRing(x0, z1, r) || pointInRing(x1, z1, r)) return true;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = r[j][0];
    const az = r[j][1];
    const bx = r[i][0];
    const bz = r[i][1];
    if (segIntersect(ax, az, bx, bz, x0, z0, x1, z0) || segIntersect(ax, az, bx, bz, x1, z0, x1, z1) || segIntersect(ax, az, bx, bz, x1, z1, x0, z1) || segIntersect(ax, az, bx, bz, x0, z1, x0, z0)) return true;
  }
  return false;
}
/** Sutherland–Hodgman：把环裁剪到轴对齐矩形内。 */
function clipRingToRect(ring, x0, z0, x1, z1) {
  let pts = ring.slice();
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  const edge = (inside, inter) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const ia = inside(a);
      const ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(inter(a, b));
    }
    pts = out;
  };
  edge((p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]);
  edge((p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]);
  edge((p) => p[1] >= z0, (a, b) => [a[0] + ((b[0] - a[0]) * (z0 - a[1])) / (b[1] - a[1]), z0]);
  edge((p) => p[1] <= z1, (a, b) => [a[0] + ((b[0] - a[0]) * (z1 - a[1])) / (b[1] - a[1]), z1]);
  return pts;
}
function bboxOf(rings) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const r of rings)
    for (const [x, z] of r) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
  return { x0, x1, z0, z1 };
}
function fillRings(ctx, rings, ox, oz, sc) {
  ctx.beginPath();
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const px = (r[i][0] - ox) * sc;
      const pz = (r[i][1] - oz) * sc;
      if (i === 0) ctx.moveTo(px, pz);
      else ctx.lineTo(px, pz);
    }
    ctx.closePath();
  }
  ctx.fill('evenodd');
}
function makeRaster(n, draw) {
  const c = createCanvas(n, n);
  const x = c.getContext('2d');
  x.fillStyle = '#000';
  x.fillRect(0, 0, n, n);
  x.fillStyle = '#fff';
  x.strokeStyle = '#fff';
  x.lineCap = 'round';
  x.lineJoin = 'round';
  draw(x, n / W.size, -HALF, -HALF);
  const d = x.getImageData(0, 0, n, n).data;
  const out = new Uint8Array(n * n);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4];
  return out;
}
function strokeLine(ctx, pts, ox, oz, sc, widthM) {
  ctx.lineWidth = Math.max(1, widthM * sc);
  ctx.beginPath();
  pts.forEach(([x, z], i) => {
    if (i === 0) ctx.moveTo((x - ox) * sc, (z - oz) * sc);
    else ctx.lineTo((x - ox) * sc, (z - oz) * sc);
  });
  ctx.stroke();
}
function polyLength(p) {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return l;
}
function pointAt(p, t) {
  const total = polyLength(p);
  let d = t * total;
  for (let i = 1; i < p.length; i++) {
    const seg = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (d <= seg || i === p.length - 1) {
      const k = seg > 0 ? clamp(d / seg, 0, 1) : 0;
      return [lerp(p[i - 1][0], p[i][0], k), lerp(p[i - 1][1], p[i][1], k), (p[i][0] - p[i - 1][0]) / (seg || 1), (p[i][1] - p[i - 1][1]) / (seg || 1)];
    }
    d -= seg;
  }
  return [p[0][0], p[0][1], 1, 0];
}
function clipRuns(p, margin) {
  const runs = [];
  let cur = [];
  for (const q of p) {
    // 边界外 margin 内的点保留以维持连续，但夹紧到世界矩形内（保证 bridges.json 等 JSON 产物不越界）
    if (Math.abs(q[0]) < HALF + margin && Math.abs(q[1]) < HALF + margin) cur.push([clamp(q[0], -HALF, HALF), clamp(q[1], -HALF, HALF)]);
    else {
      if (cur.length >= 2) runs.push(cur);
      cur = [];
    }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

// ───────────────────────── 3. 要素集合 ─────────────────────────
const LAKE_ID = '2308774';
const lakeRel = rels.get(LAKE_ID);
if (!lakeRel) throw new Error('西湖关系 2308774 未找到');
const lakeWayIds = new Set(lakeRel.members.filter((m) => m.type === 'way').map((m) => m.ref));
const lakeRings = { outer: memberRings(lakeRel, 'outer'), inner: memberRings(lakeRel, 'inner') };
const lakePolys = assemble(lakeRings.outer, lakeRings.inner).map((rings) => ({ rings, name: '西湖' }));
log('西湖:', lakeRings.outer.length, 'outer rings,', lakeRings.inner.length, 'inner rings →', lakePolys.length, 'polygons');

const isWater = (t) => t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin';
const otherWater = [];
for (const w of closedWays((t, id) => isWater(t) && !lakeWayIds.has(id))) otherWater.push({ rings: [w.pts], name: w.tags.name || '' });
for (const [id, r] of rels) {
  if (id === LAKE_ID || r.tags.type !== 'multipolygon' || !isWater(r.tags)) continue;
  for (const rings of polysFromRel(r)) otherWater.push({ rings, name: r.tags.name || '' });
}
const collectPolys = (test) => {
  const out = [];
  for (const w of closedWays((t) => test(t))) out.push([w.pts]);
  for (const [, r] of rels) if (r.tags.type === 'multipolygon' && test(r.tags)) out.push(...polysFromRel(r));
  return out;
};
const forestPolys = collectPolys((t) => t.natural === 'wood' || t.landuse === 'forest');
const parkPolys = collectPolys((t) => t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'grass' || t.natural === 'grassland');
const urbanPolys = collectPolys((t) => ['residential', 'commercial', 'retail', 'industrial'].includes(t.landuse));
const scenicRel = rels.get('13164471');
const scenicRings = scenicRel ? memberRings(scenicRel, 'outer') : [];
log('polygons: forest', forestPolys.length, 'park', parkPolys.length, 'urban', urbanPolys.length, 'scenic rings', scenicRings.length, 'other water', otherWater.length);

// 建筑
const buildings = [];
function addBuilding(p, id) {
  const q = [];
  for (const pt of p) {
    const l = q[q.length - 1];
    if (!l || Math.abs(l[0] - pt[0]) > 0.05 || Math.abs(l[1] - pt[1]) > 0.05) q.push(pt);
  }
  if (q.length > 1 && Math.abs(q[0][0] - q[q.length - 1][0]) < 0.05 && Math.abs(q[0][1] - q[q.length - 1][1]) < 0.05) q.pop();
  if (q.length < 3) return;
  const area = Math.abs(ringArea(q));
  if (area < 12) return;
  let cx = 0;
  let cz = 0;
  for (const pt of q) {
    cx += pt[0];
    cz += pt[1];
  }
  cx /= q.length;
  cz /= q.length;
  if (Math.abs(cx) > HALF + 40 || Math.abs(cz) > HALF + 40) return;
  buildings.push({ pts: q, area, cx, cz, seed: hash01(Number(BigInt(id) % 1000003n), Math.round(area)) });
}
for (const w of closedWays((t) => t.building && t.building !== 'no')) addBuilding(w.pts, w.id);
for (const [id, r] of rels) {
  if (r.tags.type !== 'multipolygon' || !r.tags.building || r.tags.building === 'no') continue;
  for (const rings of memberRings(r, 'outer')) addBuilding(rings, id);
}
log('buildings:', buildings.length);

// 道路
const roads = [];
const roadNames = [];
const roadNameIdx = new Map();
for (const [id, w] of ways) {
  const t = w.tags;
  const cls = roadClass(t.highway);
  if (cls < 0) continue;
  if ((t.tunnel && t.tunnel !== 'no') || t.area === 'yes') continue;
  if (t.layer && +t.layer < 0) continue;
  const p = ptsOf(w.nd);
  if (!p) continue;
  const bridge = !!t.bridge && t.bridge !== 'no';
  let ni = 0xffff;
  if (t.name) {
    if (!roadNameIdx.has(t.name)) {
      roadNameIdx.set(t.name, roadNames.length);
      roadNames.push(t.name);
    }
    ni = roadNameIdx.get(t.name);
  }
  for (const run of clipRuns(p, 30)) roads.push({ id, cls, bridge, elevated: bridge && cls <= 1, name: t.name || '', ni, pts: run });
}
log('roads:', roads.length, 'segments; named', roadNames.length);

// 河道线
const waterLines = [];
const WATERWAY_W = { river: 16, canal: 10, stream: 4, drain: 5, ditch: 3 };
for (const [, w] of ways) {
  const t = w.tags;
  if (!t.waterway || !(t.waterway in WATERWAY_W)) continue;
  if (t.tunnel === 'yes' || t.tunnel === 'culvert') continue;
  if (t.layer && +t.layer < 0) continue;
  const p = ptsOf(w.nd);
  if (!p) continue;
  for (const run of clipRuns(p, 30)) waterLines.push({ pts: run, width: WATERWAY_W[t.waterway] });
}
log('waterway lines:', waterLines.length);

// ───────────────────────── 4. 盆地范围与水体掩膜 ─────────────────────────
let bx0 = Infinity;
let bx1 = -Infinity;
let bz0 = Infinity;
let bz1 = -Infinity;
for (const p of lakePolys)
  for (const ring of p.rings)
    for (const [x, z] of ring) {
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (z < bz0) bz0 = z;
      if (z > bz1) bz1 = z;
    }
const M = 60;
// 盆地矩形需完整包含与湖相邻的水体（否则会在盆地边缘出现"水-陆"断崖）
const lakeBox = { x0: bx0 - M, x1: bx1 + M, z0: bz0 - M, z1: bz1 + M };
const GROW = 150;
const NEAR = 120;
const r0 = { x0: lakeBox.x0, x1: lakeBox.x1, z0: lakeBox.z0, z1: lakeBox.z1 };
for (let iter = 0; iter < 4; iter++) {
  let changed = false;
  for (const p of otherWater) {
    const bb = bboxOf(p.rings);
    if (bb.x1 < r0.x0 || bb.x0 > r0.x1 || bb.z1 < r0.z0 || bb.z0 > r0.z1) continue;
    if (bb.x1 < lakeBox.x0 - NEAR || bb.x0 > lakeBox.x1 + NEAR || bb.z1 < lakeBox.z0 - NEAR || bb.z0 > lakeBox.z1 + NEAR) continue;
    const nx0 = Math.max(lakeBox.x0 - GROW, Math.min(r0.x0, bb.x0 - 20));
    const nx1 = Math.min(lakeBox.x1 + GROW, Math.max(r0.x1, bb.x1 + 20));
    const nz0 = Math.max(lakeBox.z0 - GROW, Math.min(r0.z0, bb.z0 - 20));
    const nz1 = Math.min(lakeBox.z1 + GROW, Math.max(r0.z1, bb.z1 + 20));
    if (nx0 < r0.x0 || nx1 > r0.x1 || nz0 < r0.z0 || nz1 > r0.z1) {
      r0.x0 = nx0; r0.x1 = nx1; r0.z0 = nz0; r0.z1 = nz1;
      changed = true;
    }
  }
  if (!changed) break;
}
bx0 = r0.x0; bx1 = r0.x1; bz0 = r0.z0; bz1 = r0.z1;
const ci0 = clamp(Math.floor((bx0 - M + HALF) / COARSE_CELL), 0, CS);
const ci1 = clamp(Math.ceil((bx1 + M + HALF) / COARSE_CELL), 0, CS);
const cj0 = clamp(Math.floor((bz0 - M + HALF) / COARSE_CELL), 0, CS);
const cj1 = clamp(Math.ceil((bz1 + M + HALF) / COARSE_CELL), 0, CS);
const PX0 = -HALF + ci0 * COARSE_CELL;
const PX1 = -HALF + ci1 * COARSE_CELL;
const PZ0 = -HALF + cj0 * COARSE_CELL;
const PZ1 = -HALF + cj1 * COARSE_CELL;
const K = W.patchSubdiv;
const nxC = ci1 - ci0;
const nzC = cj1 - cj0;
const PW = nxC * K + 1;
const PH = nzC * K + 1;
const PCELL = COARSE_CELL / K;
const MW = Math.ceil(PX1 - PX0);
const MH = Math.ceil(PZ1 - PZ0);
log('basin rect x[' + PX0.toFixed(0) + ',' + PX1.toFixed(0) + '] z[' + PZ0.toFixed(0) + ',' + PZ1.toFixed(0) + '] coarse cells ' + nxC + 'x' + nzC + ' patch ' + PW + 'x' + PH + ' @' + PCELL.toFixed(2) + 'm, mask ' + MW + 'x' + MH);

const mkCanvas = createCanvas(MW, MH);
const mkCtx = mkCanvas.getContext('2d');
mkCtx.fillStyle = '#000';
mkCtx.fillRect(0, 0, MW, MH);
mkCtx.fillStyle = '#fff';
const basinWater = [];
for (const p of [...lakePolys, ...otherWater]) {
  const bb = bboxOf(p.rings);
  if (bb.x1 < PX0 || bb.x0 > PX1 || bb.z1 < PZ0 || bb.z0 > PZ1) continue;
  // 包围盒相交不等于多边形相交（钱塘江的包围盒覆盖整个世界）
  if (!p.rings.some((r) => ringIntersectsRect(r, PX0, PZ0, PX1, PZ1))) continue;
  p.inBasin = true;
  p.crosses = !p.rings.every((r) => r.every(([x, z]) => x >= PX0 && x <= PX1 && z >= PZ0 && z <= PZ1));
  fillRings(mkCtx, p.rings, PX0, PZ0, 1);
  basinWater.push(p);
}
const mkData = mkCtx.getImageData(0, 0, MW, MH).data;
const mask = new Uint8Array(MW * MH);
for (let i = 0; i < mask.length; i++) mask[i] = mkData[i * 4] > 127 ? 1 : 0;
const crossing = basinWater.filter((p) => p.crosses);
log('basin water polygons:', basinWater.length, '(crossing basin edge:', crossing.length + ')');
if (crossing.length) log('  crossing names:', crossing.map((p) => p.name || '(unnamed)').join(', ').slice(0, 300));

const inv = new Uint8Array(mask.length);
for (let i = 0; i < mask.length; i++) inv[i] = 1 - mask[i];
const dOut = edt(mask, MW, MH);
const dIn = edt(inv, MW, MH);
const sdf = new Float32Array(mask.length);
for (let i = 0; i < mask.length; i++) sdf[i] = mask[i] ? -dIn[i] : dOut[i];
function sdfAt(x, z) {
  return bilinear(sdf, MW, x - PX0 - 0.5, z - PZ0 - 0.5);
}
log('SDF done; water area in basin', ((mask.reduce((a, b) => a + b, 0)) / 1e6).toFixed(2), 'km2');

// ───────────────────────── 5. 栅格：地表覆盖 / 水 / 路 / 建筑 ─────────────────────────
const LC = W.landcoverN;
const forestR = makeRaster(LC, (c, sc, ox, oz) => forestPolys.forEach((r) => fillRings(c, r, ox, oz, sc)));
const parkR = makeRaster(LC, (c, sc, ox, oz) => parkPolys.forEach((r) => fillRings(c, r, ox, oz, sc)));
const urbanR = makeRaster(LC, (c, sc, ox, oz) => {
  urbanPolys.forEach((r) => fillRings(c, r, ox, oz, sc));
  for (const b of buildings) fillRings(c, [b.pts], ox, oz, sc);
  for (const r of roads) if (r.cls <= 4) strokeLine(c, r.pts, ox, oz, sc, ROAD_CLASSES[r.cls][1] + 6);
});
const waterR = makeRaster(LC, (c, sc, ox, oz) => {
  for (const p of [...lakePolys, ...otherWater]) fillRings(c, p.rings, ox, oz, sc);
  for (const l of waterLines) strokeLine(c, l.pts, ox, oz, sc, l.width);
});
const RM = 4096;
const roadR = makeRaster(RM, (c, sc, ox, oz) => {
  for (const r of roads) strokeLine(c, r.pts, ox, oz, sc, ROAD_CLASSES[r.cls][1]);
});
const bldR = makeRaster(RM, (c, sc, ox, oz) => {
  for (const b of buildings) fillRings(c, [b.pts], ox, oz, sc);
});
log('rasters done');

// ───────────────────────── 6. 高程 ─────────────────────────
const hgt = fs.readFileSync(path.join(CACHE, 'N30E120.hgt'));
function srtmRaw(row, col) {
  const v = hgt.readInt16BE((clamp(row, 0, 3600) * 3601 + clamp(col, 0, 3600)) * 2);
  return v < 2 ? 2 : v;
}
function cubic(p0, p1, p2, p3, t) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}
function srtmAt(x, z) {
  const lat = W.lat0 - z / W.mPerDegLat;
  const lon = W.lon0 + x / M_PER_DEG_LON;
  const fr = (31 - lat) * 3600;
  const fc = (lon - 120) * 3600;
  const r0 = Math.floor(fr);
  const c0 = Math.floor(fc);
  const tr = fr - r0;
  const tc = fc - c0;
  const rows = [];
  for (let k = -1; k <= 2; k++) {
    const v = [0, 1, 2, 3].map((m) => srtmRaw(r0 + k, c0 - 1 + m));
    rows.push(cubic(v[0], v[1], v[2], v[3], tc));
  }
  return cubic(rows[0], rows[1], rows[2], rows[3], tr);
}
const Hraw = new Float32Array(N * N);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) Hraw[j * N + i] = srtmAt(-HALF + i * CELL, -HALF + j * CELL);
log('SRTM resampled; max', Math.max(...Hraw.filter((_, i) => i % 97 === 0)).toFixed(1));

function minFilter(src, n, r) {
  const tmp = new Float32Array(n * n);
  const out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const row = j * n;
    for (let i = 0; i < n; i++) {
      let m = Infinity;
      for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) if (src[row + k] < m) m = src[row + k];
      tmp[row + i] = m;
    }
  }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      let m = Infinity;
      for (let k = Math.max(0, j - r); k <= Math.min(n - 1, j + r); k++) if (tmp[k * n + i] < m) m = tmp[k * n + i];
      out[j * n + i] = m;
    }
  return out;
}
function boxBlur(src, n, r) {
  const tmp = new Float32Array(n * n);
  const out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const row = j * n;
    let acc = 0;
    let cnt = 0;
    for (let k = 0; k <= Math.min(n - 1, r); k++) {
      acc += src[row + k];
      cnt++;
    }
    for (let i = 0; i < n; i++) {
      tmp[row + i] = acc / cnt;
      const add = i + r + 1;
      const sub = i - r;
      if (add < n) {
        acc += src[row + add];
        cnt++;
      }
      if (sub >= 0) {
        acc -= src[row + sub];
        cnt--;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    let acc = 0;
    let cnt = 0;
    for (let k = 0; k <= Math.min(n - 1, r); k++) {
      acc += tmp[k * n + i];
      cnt++;
    }
    for (let j = 0; j < n; j++) {
      out[j * n + i] = acc / cnt;
      const add = j + r + 1;
      const sub = j - r;
      if (add < n) {
        acc += tmp[add * n + i];
        cnt++;
      }
      if (sub >= 0) {
        acc -= tmp[sub * n + i];
        cnt--;
      }
    }
  }
  return out;
}
// 城市区 SRTM 含建筑高度：用形态学开运算估计裸地，再按建成区权重混合。
const Heroded = boxBlur(minFilter(Hraw, N, 8), N, 5);
const urbanW = new Float32Array(N * N);
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const li = Math.min(LC - 1, Math.floor((i / (N - 1)) * LC));
    const lj = Math.min(LC - 1, Math.floor((j / (N - 1)) * LC));
    urbanW[j * N + i] = urbanR[lj * LC + li] ? 1 : 0;
  }
const urbanS = boxBlur(urbanW, N, 4);
const H = new Float32Array(N * N);
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const k = j * N + i;
    const il = Math.max(0, i - 1);
    const ir = Math.min(N - 1, i + 1);
    const ju = Math.max(0, j - 1);
    const jd = Math.min(N - 1, j + 1);
    const gx = (Hraw[j * N + ir] - Hraw[j * N + il]) / ((ir - il) * CELL);
    const gz = (Hraw[jd * N + i] - Hraw[ju * N + i]) / ((jd - ju) * CELL);
    const slope = Math.hypot(gx, gz);
    const amp = smoothstep(0.06, 0.22, slope) * 4.0;
    const x = -HALF + i * CELL;
    const z = -HALF + j * CELL;
    const noise = fbm(x / 55, z / 55) - 0.47;
    const natural = Hraw[k] + amp * noise;
    const w = clamp(urbanS[k] * 1.3, 0, 1);
    H[k] = lerp(natural, Heroded[k], w);
  }
function bareAt(x, z) {
  return bilinear(H, N, (x + HALF) / CELL, (z + HALF) / CELL);
}

// ── 盆地外水体（河流、池塘、钱塘江）：裁剪到世界矩形、推算水位并下挖河床 ──
// 钱塘江等大型水体的包围盒覆盖整个世界，但并不经过盆地；只有真正与盆地补丁相交的水体才交给 SDF 处理。
const waterItems = [];
{
  const WX0 = -HALF + 2;
  const WX1 = HALF - 2;
  const WZ0 = -HALF + 2;
  const WZ1 = HALF - 2;
  let carved = 0;
  for (const p of otherWater) {
    if (p.inBasin) continue;
    const bb = bboxOf(p.rings);
    if (bb.x1 < WX0 || bb.x0 > WX1 || bb.z1 < WZ0 || bb.z0 > WZ1) continue;
    const rings = p.rings.map((r) => clipRingToRect(r, WX0, WZ0, WX1, WZ1)).filter((r) => r.length >= 3);
    if (!rings.length || Math.abs(ringArea(rings[0])) < 4) continue;
    const outer = rings[0];
    const holes = rings.slice(1);
    const sb = bboxOf([outer]);
    const samples = [];
    for (let k = 0; k < 600; k++) {
      const x = lerp(sb.x0, sb.x1, hash01(k, 11));
      const z = lerp(sb.z0, sb.z1, hash01(k, 29));
      if (pointInRing(x, z, outer) && !holes.some((r) => pointInRing(x, z, r))) samples.push(bareAt(x, z));
    }
    if (!samples.length) samples.push(bareAt((sb.x0 + sb.x1) / 2, (sb.z0 + sb.z1) / 2));
    samples.sort((a, b) => a - b);
    const level = samples[Math.floor(samples.length / 2)] + 0.25;
    waterItems.push({ kind: Math.abs(ringArea(outer)) > 50000 ? 1 : 0, level, rings });
    // 河床下挖到水位以下 0.6 m：SRTM 在岸线处把江岸高度带进水面多边形，不处理会出现“岸”伸进江里。
    // 水体内一律挖到河床；水体外的岸坡在 OUT_BAND 内从 lip（水位 − 0.1 m）平滑升回原地面，只降不升。
    // 这样岸线就是水面多边形本身的边（平滑），而不是粗网格（20.5 m）上被硬切出来的阶梯；
    // 岸坡宽度按“平均半宽”（水面面积/边界总长）取，窄河道不会被挖成宽谷，宽江面取上限 45 m。
    const bed = level - 0.6;
    const lip = level - 0.1;
    let perim = 0;
    for (const r of rings)
      for (let i = 0, n = r.length; i < n; i++) {
        const a = r[i];
        const b = r[(i + 1) % n];
        perim += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
    const waterArea = Math.abs(ringArea(outer)) - holes.reduce((s, r) => s + Math.abs(ringArea(r)), 0);
    const OUT_BAND = clamp(waterArea / Math.max(perim, 1), 20, 45);
    const i0 = Math.max(0, Math.floor((sb.x0 - OUT_BAND + HALF) / CELL));
    const i1 = Math.min(N - 1, Math.ceil((sb.x1 + OUT_BAND + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((sb.z0 - OUT_BAND + HALF) / CELL));
    const j1 = Math.min(N - 1, Math.ceil((sb.z1 + OUT_BAND + HALF) / CELL));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = -HALF + i * CELL;
        const z = -HALF + j * CELL;
        const k = j * N + i;
        if (pointInRing(x, z, outer) && !holes.some((r) => pointInRing(x, z, r))) {
          if (H[k] > bed) {
            H[k] = bed;
            carved++;
          }
          continue;
        }
        const d = holes.length ? Math.min(distToRing(x, z, outer), ...holes.map((r) => distToRing(x, z, r))) : distToRing(x, z, outer);
        if (d >= OUT_BAND) continue;
        const target = lerp(Math.min(H[k], lip), H[k], smoothstep(0, OUT_BAND, d));
        if (target < H[k] - 1e-4) {
          H[k] = target;
          carved++;
        }
      }
  }
  log('outer water items:', waterItems.length, '| carved bed cells:', carved);
}
const CN = CS + 1;
const Hc = new Float32Array(CN * CN);
for (let j = 0; j < CN; j++) for (let i = 0; i < CN; i++) Hc[j * CN + i] = H[j * 2 * N + i * 2];
// 山体森林：OSM 林地多边形覆盖不全，按坡度/海拔补充（排除建成区与水体）
{
  let added = 0;
  for (let j = 0; j < LC; j++)
    for (let i = 0; i < LC; i++) {
      const k = j * LC + i;
      if (forestR[k] || urbanR[k] || waterR[k]) continue;
      const x = -HALF + ((i + 0.5) / LC) * W.size;
      const z = -HALF + ((j + 0.5) / LC) * W.size;
      const h = bilinear(Hraw, N, (x + HALF) / CELL, (z + HALF) / CELL);
      const gx = (bilinear(Hraw, N, (x + 30 + HALF) / CELL, (z + HALF) / CELL) - bilinear(Hraw, N, (x - 30 + HALF) / CELL, (z + HALF) / CELL)) / 60;
      const gz = (bilinear(Hraw, N, (x + HALF) / CELL, (z + 30 + HALF) / CELL) - bilinear(Hraw, N, (x + HALF) / CELL, (z - 30 + HALF) / CELL)) / 60;
      const slope = Math.hypot(gx, gz);
      if (h > 30 || slope > 0.16) {
        forestR[k] = 255;
        added++;
      }
    }
  log('hill forest added cells:', added, '(' + ((added * (W.size / LC) ** 2) / 1e6).toFixed(2) + ' km2)');
}
log('heights: bare-earth blend done');

// ───────────────────────── 7. 水位与盆地补丁 ─────────────────────────
const shore = [];
for (let j = 0; j < MH; j += 5)
  for (let i = 0; i < MW; i += 5) {
    const d = sdf[j * MW + i];
    if (d > 1 && d < 40) shore.push(bareAt(PX0 + i + 0.5, PZ0 + j + 0.5));
  }
shore.sort((a, b) => a - b);
const p10 = shore[Math.floor(shore.length * 0.1)];
const waterLevel = p10 - 0.8;
log('shore samples', shore.length, 'p10', p10.toFixed(2), '→ waterLevel', waterLevel.toFixed(2));

const P = new Float32Array(PW * PH);
let nanCount = 0;
for (let pj = 0; pj < PH; pj++)
  for (let pi = 0; pi < PW; pi++) {
    const x = PX0 + pi * PCELL;
    const z = PZ0 + pj * PCELL;
    const edge = Math.min(pi, PW - 1 - pi, pj, PH - 1 - pj) * PCELL;
    const coarse = bilinear(Hc, CN, (x + HALF) / COARSE_CELL, (z + HALF) / COARSE_CELL);
    let h = coarse;
    if (edge > 0) h = lerp(coarse, fineHeight(sdfAt(x, z), bareAt(x, z), waterLevel), smoothstep(0, 45, edge));
    if (!Number.isFinite(h)) {
      nanCount++;
      h = coarse;
    }
    P[pj * PW + pi] = h;
  }
let seamStep = 0;
for (let pi = 0; pi < PW; pi++) for (const [a, b] of [[0, 1], [PH - 1, PH - 2]]) seamStep = Math.max(seamStep, Math.abs(P[a * PW + pi] - P[b * PW + pi]));
for (let pj = 0; pj < PH; pj++) for (const [a, b] of [[0, 1], [PW - 1, PW - 2]]) seamStep = Math.max(seamStep, Math.abs(P[pj * PW + a] - P[pj * PW + b]));
log('patch heights done; NaN', nanCount, 'max seam step', seamStep.toFixed(3), 'm');

// ───────────────────────── 8. 输出：地形 / 补丁 / SDF / 地表覆盖 ─────────────────────────
function toDm(arr) {
  const out = new Int16Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = Math.round(clamp(arr[i], -3200, 3200) * 10);
  return out;
}
fs.writeFileSync(path.join(OUT, 'terrain.bin'), Buffer.from(toDm(H).buffer));
fs.writeFileSync(path.join(OUT, 'patch.bin'), Buffer.from(toDm(P).buffer));

const SN = W.sdfN;
const sdfCanvas = createCanvas(SN, SN);
const sdfCtx = sdfCanvas.getContext('2d');
const sdfImg = sdfCtx.createImageData(SN, SN);
for (let j = 0; j < SN; j++)
  for (let i = 0; i < SN; i++) {
    const x = PX0 + ((i + 0.5) / SN) * (PX1 - PX0);
    const z = PZ0 + ((j + 0.5) / SN) * (PZ1 - PZ0);
    const b = Math.round((clamp(sdfAt(x, z) / W.sdfRange, -1, 1) * 0.5 + 0.5) * 255);
    const k = (j * SN + i) * 4;
    sdfImg.data[k] = sdfImg.data[k + 1] = sdfImg.data[k + 2] = b;
    sdfImg.data[k + 3] = 255;
  }
sdfCtx.putImageData(sdfImg, 0, 0);
fs.writeFileSync(path.join(OUT, 'lake-sdf.png'), sdfCanvas.toBuffer('image/png'));

const lcCanvas = createCanvas(LC, LC);
const lcCtx = lcCanvas.getContext('2d');
const lcImg = lcCtx.createImageData(LC, LC);
for (let i = 0; i < LC * LC; i++) {
  lcImg.data[i * 4] = forestR[i];
  lcImg.data[i * 4 + 1] = parkR[i];
  lcImg.data[i * 4 + 2] = urbanR[i];
  lcImg.data[i * 4 + 3] = 255;
}
lcCtx.putImageData(lcImg, 0, 0);
fs.writeFileSync(path.join(OUT, 'landcover.png'), lcCanvas.toBuffer('image/png'));
log('terrain/patch/sdf/landcover written');

// ───────────────────────── 9. 输出：矢量 ─────────────────────────
class Writer {
  constructor() {
    this.b = Buffer.alloc(1 << 20);
    this.p = 0;
  }
  ensure(n) {
    if (this.p + n > this.b.length) {
      const nb = Buffer.alloc(Math.max(this.b.length * 2, this.p + n));
      this.b.copy(nb);
      this.b = nb;
    }
  }
  u8(v) {
    this.ensure(1);
    this.b.writeUInt8(v & 255, this.p);
    this.p += 1;
  }
  u16(v) {
    this.ensure(2);
    this.b.writeUInt16LE(clamp(Math.round(v), 0, 65535), this.p);
    this.p += 2;
  }
  i16(v) {
    this.ensure(2);
    this.b.writeInt16LE(clamp(Math.round(v), -32768, 32767), this.p);
    this.p += 2;
  }
  u32(v) {
    this.ensure(4);
    this.b.writeUInt32LE(v >>> 0, this.p);
    this.p += 4;
  }
  bytes(buf) {
    this.ensure(buf.length);
    buf.copy(this.b, this.p);
    this.p += buf.length;
  }
  done() {
    return this.b.subarray(0, this.p);
  }
}
const q = (v) => (v + HALF) / W.size * 65535;
const magic = (w, s) => {
  for (let i = 0; i < 4; i++) w.u8(s.charCodeAt(i));
};

// 道路
const rw = new Writer();
magic(rw, 'XHRD');
rw.u32(roads.length);
for (const r of roads) {
  rw.u8(r.cls);
  rw.u8((r.bridge ? 1 : 0) | (r.elevated ? 2 : 0));
  rw.u16(r.ni);
  rw.u16(r.pts.length);
  for (const [x, z] of r.pts) {
    rw.u16(q(x));
    rw.u16(q(z));
  }
}
fs.writeFileSync(path.join(OUT, 'roads.bin'), rw.done());

// 建筑（先用 CBD 权重与景区判定）
const CBD = project(30.256, 120.162);
const bw = new Writer();
magic(bw, 'XHBD');
bw.u32(buildings.length);
const stats = { scenic: 0, cbd: 0, maxH: 0 };
for (const b of buildings) {
  const bli = Math.min(LC - 1, Math.floor(((b.cx + HALF) / W.size) * LC));
  const blj = Math.min(LC - 1, Math.floor(((b.cz + HALF) / W.size) * LC));
  const scenic = scenicRings.some((r) => pointInRing(b.cx, b.cz, r)) || (b.cx > PX0 && b.cx < PX1 && b.cz > PZ0 && b.cz < PZ1) || forestR[blj * LC + bli] > 0 || parkR[blj * LC + bli] > 0;
  const dc = Math.hypot(b.cx - CBD[0], b.cz - CBD[1]);
  const cbd = Math.exp(-(dc * dc) / (2 * 900 * 900));
  const r1 = b.seed;
  const r2 = hash01(Math.round(b.area * 7), Math.round(b.cx * 3));
  const spec = buildingSpec(b.area, r1, r2, { scenic, cbd });
  if (scenic) stats.scenic++;
  if (cbd > 0.5) stats.cbd++;
  if (spec.h > stats.maxH) stats.maxH = spec.h;
  bw.u8(Math.round(spec.h));
  bw.u8(spec.style);
  bw.u8(spec.roof);
  bw.u8(0);
  bw.u16(b.pts.length);
  for (const [x, z] of b.pts) {
    bw.u16(q(x));
    bw.u16(q(z));
  }
}
fs.writeFileSync(path.join(OUT, 'buildings.bin'), bw.done());
log('buildings: scenic', stats.scenic, 'cbd-core', stats.cbd, 'max height', stats.maxH.toFixed(0));

// 桥梁
const ARCH = new Set(['断桥', '锦带桥', '西泠桥', '玉带桥', '双投桥', '长桥', '跨虹桥', '东浦桥', '压堤桥', '望山桥', '锁澜桥', '映波桥']);
const bridges = [];
for (const r of roads) {
  if (!r.bridge) continue;
  const len = polyLength(r.pts);
  if (r.elevated) {
    bridges.push({ name: r.name, kind: 'elevated', cls: r.cls, width: ROAD_CLASSES[r.cls][1], len: +len.toFixed(1), pts: r.pts.map((p) => [+p[0].toFixed(2), +p[1].toFixed(2)]) });
    continue;
  }
  const inB = r.pts.every(([x, z]) => x > PX0 && x < PX1 && z > PZ0 && z < PZ1);
  if (!inB) continue;
  const mid = pointAt(r.pts, 0.5);
  const a = r.pts[0];
  const b = r.pts[r.pts.length - 1];
  const sMid = sdfAt(mid[0], mid[1]);
  const sA = sdfAt(a[0], a[1]);
  const sB = sdfAt(b[0], b[1]);
  if (sMid >= 0) continue;
  const arch = sA > 0 && sB > 0 && len <= 130 && (ARCH.has(r.name) || (r.cls >= 3 && r.cls <= 6 && len >= 10));
  bridges.push({ name: r.name, kind: arch ? 'arch' : 'flat', cls: r.cls, width: ROAD_CLASSES[r.cls][1], len: +len.toFixed(1), pts: r.pts.map((p) => [+p[0].toFixed(2), +p[1].toFixed(2)]) });
}
fs.writeFileSync(path.join(OUT, 'bridges.json'), JSON.stringify(bridges));
log('bridges:', bridges.length, 'arch', bridges.filter((b) => b.kind === 'arch').length, 'flat', bridges.filter((b) => b.kind === 'flat').length, 'elevated', bridges.filter((b) => b.kind === 'elevated').length);

// 水体（非西湖：河流、池塘、钱塘江）与河道线
const ww = new Writer();
magic(ww, 'XHWT');
for (const l of waterLines) waterItems.push({ kind: 2, level: 0, width: l.width, rings: [l.pts] });
ww.u32(waterItems.length);
for (const it of waterItems) {
  ww.u8(it.kind);
  ww.u8(0);
  ww.i16(it.level * 10);
  ww.u16((it.width || 0) * 10);
  ww.u16(it.rings.length);
  for (const r of it.rings) {
    ww.u16(r.length);
    for (const [x, z] of r) {
      ww.u16(q(x));
      ww.u16(q(z));
    }
  }
}
fs.writeFileSync(path.join(OUT, 'water.bin'), ww.done());
log('water decals:', waterItems.length);

// ───────────────────────── 10. 树木 ─────────────────────────
const landmarkExcl = LANDMARKS.filter((l) => l.r > 0).map((l) => {
  const [x, z] = project(l.lat, l.lon);
  return { x, z, r: l.r };
});
const treeArr = [];
const speciesCount = [0, 0, 0, 0, 0];
function addTree(x, z, species, size) {
  if (Math.abs(x) > HALF - 6 || Math.abs(z) > HALF - 6) return;
  const li = Math.min(LC - 1, Math.floor(((x + HALF) / W.size) * LC));
  const lj = Math.min(LC - 1, Math.floor(((z + HALF) / W.size) * LC));
  if (waterR[lj * LC + li]) return;
  const ri = Math.min(RM - 1, Math.floor(((x + HALF) / W.size) * RM));
  const rj = Math.min(RM - 1, Math.floor(((z + HALF) / W.size) * RM));
  if (bldR[rj * RM + ri] || roadR[rj * RM + ri]) return;
  for (const l of landmarkExcl) if ((x - l.x) * (x - l.x) + (z - l.z) * (z - l.z) < l.r * l.r) return;
  treeArr.push(q(x), q(z), species, size, Math.floor(hash01(Math.round(x * 10), Math.round(z * 10)) * 65535));
  speciesCount[species]++;
}
function inBasin(x, z) {
  return x > PX0 && x < PX1 && z > PZ0 && z < PZ1;
}
// 林地
{
  const step = 10.5;
  const n = Math.floor(W.size / step);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const h1 = hash01(i, j);
      if (h1 > 0.85) continue;
      const x = -HALF + (i + 0.5 + (hash01(i + 7, j + 3) - 0.5) * 0.9) * step;
      const z = -HALF + (j + 0.5 + (hash01(i + 13, j + 17) - 0.5) * 0.9) * step;
      const li = Math.min(LC - 1, Math.floor(((x + HALF) / W.size) * LC));
      const lj = Math.min(LC - 1, Math.floor(((z + HALF) / W.size) * LC));
      if (!forestR[lj * LC + li]) continue;
      addTree(x, z, hash01(i + 31, j + 5) < 0.3 ? 4 : 3, 110 + Math.floor(hash01(i + 3, j + 41) * 145));
    }
}
// 公园
{
  const step = 9;
  const n = Math.floor(W.size / step);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      if (hash01(i + 101, j + 211) > 0.34) continue;
      const x = -HALF + (i + 0.5 + (hash01(i + 7, j + 3) - 0.5) * 0.9) * step;
      const z = -HALF + (j + 0.5 + (hash01(i + 13, j + 17) - 0.5) * 0.9) * step;
      const li = Math.min(LC - 1, Math.floor(((x + HALF) / W.size) * LC));
      const lj = Math.min(LC - 1, Math.floor(((z + HALF) / W.size) * LC));
      if (!parkR[lj * LC + li] || forestR[lj * LC + li]) continue;
      const nearWater = inBasin(x, z) && sdfAt(x, z) < 14;
      addTree(x, z, nearWater ? 0 : 2, 120 + Math.floor(hash01(i + 3, j + 41) * 120));
    }
}
// 行道树与堤柳
for (const r of roads) {
  if (r.elevated) continue;
  const basin = r.pts.every(([x, z]) => inBasin(x, z));
  const width = ROAD_CLASSES[r.cls][1];
  if (basin && r.cls >= 3 && r.cls <= 6) {
    const causeway = r.name === '苏堤' || r.name === '白堤';
    const step = 6.8;
    const len = polyLength(r.pts);
    const cnt = Math.max(1, Math.floor(len / step));
    for (let k = 0; k <= cnt; k++) {
      const [x, z, tx, tz] = pointAt(r.pts, k / cnt);
      for (const side of [-1, 1]) {
        const ox = x - tz * side * (width / 2 + 1.5);
        const oz = z + tx * side * (width / 2 + 1.5);
        const d = sdfAt(ox, oz);
        if (d < 0.9 || d > 60) continue;
        const h = hash01(k * 2 + (side > 0 ? 1 : 0), Math.round(x));
        const peach = causeway ? k % 3 === 1 : h < 0.12;
        addTree(ox, oz, peach ? 1 : 0, 150 + Math.floor(h * 90));
      }
    }
  } else if (r.cls >= 2 && r.cls <= 5) {
    const step = 13;
    const len = polyLength(r.pts);
    const cnt = Math.floor(len / step);
    for (let k = 0; k <= cnt; k++) {
      const [x, z, tx, tz] = pointAt(r.pts, k / cnt);
      const li = Math.min(LC - 1, Math.floor(((x + HALF) / W.size) * LC));
      const lj = Math.min(LC - 1, Math.floor(((z + HALF) / W.size) * LC));
      if (!urbanR[lj * LC + li]) continue;
      for (const side of [-1, 1]) {
        if (hash01(k * 2 + (side > 0 ? 1 : 0), Math.round(z)) > 0.72) continue;
        addTree(x - tz * side * (width / 2 + 1.6), z + tx * side * (width / 2 + 1.6), 2, 120 + Math.floor(hash01(k, Math.round(x)) * 100));
      }
    }
  }
}
// 湖岸柳（岸线 1.5–7 m，且 22 m 内有道路/园路）
{
  const cell = 22;
  const hash = new Map();
  for (const r of roads) {
    if (r.cls < 3 || r.cls > 7) continue;
    for (const [x, z] of r.pts) {
      if (!inBasin(x, z)) continue;
      const key = Math.floor(x / cell) + ',' + Math.floor(z / cell);
      if (!hash.has(key)) hash.set(key, true);
    }
  }
  for (let j = 3; j < MH - 3; j += 5)
    for (let i = 3; i < MW - 3; i += 5) {
      const d = sdf[j * MW + i];
      if (d < 1.5 || d > 7) continue;
      const x = PX0 + i + 0.5;
      const z = PZ0 + j + 0.5;
      const cx = Math.floor(x / cell);
      const cz = Math.floor(z / cell);
      let near = false;
      for (let a = -1; a <= 1 && !near; a++) for (let b = -1; b <= 1 && !near; b++) if (hash.has(cx + a + ',' + (cz + b))) near = true;
      if (!near) continue;
      addTree(x, z, hash01(i, j) < 0.15 ? 1 : 0, 140 + Math.floor(hash01(i + 9, j + 4) * 100));
    }
}
const tw = new Writer();
magic(tw, 'XHTR');
tw.u32(treeArr.length / 5);
for (let i = 0; i < treeArr.length; i += 5) {
  tw.u16(treeArr[i]);
  tw.u16(treeArr[i + 1]);
  tw.u8(treeArr[i + 2]);
  tw.u8(treeArr[i + 3]);
  tw.u16(treeArr[i + 4]);
}
fs.writeFileSync(path.join(OUT, 'trees.bin'), tw.done());
log('trees:', treeArr.length / 5, 'species [willow,peach,broadleaf,hill,conifer] =', speciesCount.join(','));

// ───────────────────────── 11. 地标 / meta / 预览 ─────────────────────────
const lmOut = LANDMARKS.map((l) => {
  const [x, z] = project(l.lat, l.lon);
  return { id: l.id, name: l.name, group: l.group, x: +x.toFixed(2), z: +z.toFixed(2), lat: l.lat, lon: l.lon, cam: l.cam, desc: l.desc, featured: FEATURED.indexOf(l.id) };
});
fs.writeFileSync(path.join(OUT, 'landmarks.json'), JSON.stringify(lmOut));

const meta = {
  generatedAt: new Date().toISOString(),
  sources: {
    osm: '© OpenStreetMap contributors (ODbL) — https://www.openstreetmap.org/copyright',
    dem: 'SRTM 1-arcsec (NASA/USGS) via AWS Open Data / Mapzen Terrain Tiles',
  },
  waterLevel: +waterLevel.toFixed(3),
  patch: { x0: PX0, z0: PZ0, x1: PX1, z1: PZ1, nx: nxC, nz: nzC, subdiv: K, w: PW, h: PH, cell: PCELL },
  sdf: { n: SN, range: W.sdfRange },
  counts: {
    osmNodes: nodes.size,
    osmWays: ways.size,
    osmRelations: rels.size,
    lakeOuterRings: lakeRings.outer.length,
    lakeInnerRings: lakeRings.inner.length,
    buildings: buildings.length,
    roads: roads.length,
    bridges: bridges.length,
    waterDecals: waterItems.length,
    trees: treeArr.length / 5,
    landmarks: lmOut.length,
  },
  roadNames,
  roadClasses: ROAD_CLASSES,
  stats: { shoreP10: +p10.toFixed(2), seamStep: +seamStep.toFixed(3), patchNaN: nanCount, scenicBuildings: stats.scenic, cbdBuildings: stats.cbd },
};
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta));

// 小地图 + 预览
function drawMap(n, hillshade) {
  const c = createCanvas(n, n);
  const x = c.getContext('2d');
  const sc = n / W.size;
  if (hillshade) {
    const img = x.createImageData(n, n);
    const L = [-0.55, 0.62, 0.56];
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const wx = -HALF + ((i + 0.5) / n) * W.size;
        const wz = -HALF + ((j + 0.5) / n) * W.size;
        const h0 = bareAt(wx, wz);
        const gx = (bareAt(wx + 12, wz) - bareAt(wx - 12, wz)) / 24;
        const gz = (bareAt(wx, wz + 12) - bareAt(wx, wz - 12)) / 24;
        const nl = Math.hypot(gx, 1, gz);
        const sh = clamp((-gx * L[0] + L[1] - gz * L[2]) / nl, 0, 1.2);
        const li = Math.min(LC - 1, Math.floor((i / n) * LC));
        const lj = Math.min(LC - 1, Math.floor((j / n) * LC));
        const f = forestR[lj * LC + li] ? 1 : 0;
        const wtr = waterR[lj * LC + li] ? 1 : 0;
        const k = (j * n + i) * 4;
        const base = wtr ? [120, 165, 190] : f ? [110, 150, 95] : [205, 200, 180];
        const s = wtr ? 1 : 0.45 + sh * 0.75;
        img.data[k] = clamp(base[0] * s, 0, 255);
        img.data[k + 1] = clamp(base[1] * s, 0, 255);
        img.data[k + 2] = clamp(base[2] * s, 0, 255);
        img.data[k + 3] = 255;
      }
    x.putImageData(img, 0, 0);
  } else {
    x.fillStyle = '#e9e5d8';
    x.fillRect(0, 0, n, n);
    x.fillStyle = '#cfe2bf';
    for (const r of forestPolys) fillRings(x, r, -HALF, -HALF, sc);
    x.fillStyle = '#dcebc9';
    for (const r of parkPolys) fillRings(x, r, -HALF, -HALF, sc);
    x.fillStyle = '#a5cde0';
    for (const p of [...lakePolys, ...otherWater]) fillRings(x, p.rings, -HALF, -HALF, sc);
    x.strokeStyle = '#a5cde0';
    for (const l of waterLines) strokeLine(x, l.pts, -HALF, -HALF, sc, l.width);
  }
  x.fillStyle = hillshade ? 'rgba(210,205,195,0.85)' : '#d5d0c4';
  for (const b of buildings) fillRings(x, [b.pts], -HALF, -HALF, sc);
  for (const r of roads) {
    if (r.cls > 7) continue;
    const wM = Math.max(ROAD_CLASSES[r.cls][1], hillshade ? 5 : 3);
    x.strokeStyle = r.cls <= 2 ? (hillshade ? 'rgba(250,225,150,0.95)' : '#f6c96b') : r.cls <= 5 ? (hillshade ? 'rgba(255,255,255,0.9)' : '#ffffff') : hillshade ? 'rgba(255,255,255,0.55)' : '#f4f1ea';
    strokeLine(x, r.pts, -HALF, -HALF, sc, wM);
  }
  if (hillshade) {
    x.fillStyle = '#e04b3a';
    for (const l of lmOut) {
      x.beginPath();
      x.arc((l.x + HALF) * sc, (l.z + HALF) * sc, 3.2, 0, Math.PI * 2);
      x.fill();
    }
    x.strokeStyle = 'rgba(255,80,60,0.9)';
    x.lineWidth = 1.5;
    x.strokeRect((PX0 + HALF) * sc, (PZ0 + HALF) * sc, (PX1 - PX0) * sc, (PZ1 - PZ0) * sc);
  }
  return c;
}
fs.writeFileSync(path.join(OUT, 'minimap.png'), drawMap(W.minimapN, false).toBuffer('image/png'));
fs.mkdirSync(CACHE, { recursive: true });
fs.writeFileSync(path.join(CACHE, 'preview.png'), drawMap(1400, true).toBuffer('image/png'));
const sizes = fs.readdirSync(OUT).map((f) => f + ' ' + (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0) + 'KB');
log('done. outputs:', sizes.join(', '));
