#!/usr/bin/env node
// 校验 public/data 下的烘焙产物：文件齐全、尺寸与 meta 一致、二进制可完整解析、坐标与地标合法。
// 用法：node scripts/check-data.mjs   （npm run data:check）
// 退出码：0 = 全部通过；1 = 存在失败项。
import fs from 'node:fs';
import path from 'node:path';
import pngjs from 'pngjs';
import { ROOT, W, HALF, M_PER_DEG_LON, OUT, project } from './world.mjs';

const { PNG } = pngjs;

const fails = [];
let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) fails.push(msg);
  return !!cond;
}
const info = (msg) => console.log('  ' + msg);
const section = (name) => console.log('\n[' + name + ']');
const kb = (n) => (n / 1024).toFixed(0).padStart(8) + ' KB';

const FILES = ['meta.json', 'terrain.bin', 'patch.bin', 'landcover.png', 'lake-sdf.png', 'roads.bin', 'buildings.bin', 'water.bin', 'trees.bin', 'bridges.json', 'landmarks.json', 'minimap.png'];

// ───────────── 文件 ─────────────
section('文件');
let total = 0;
for (const f of FILES) {
  const p = path.join(OUT, f);
  if (!ok(fs.existsSync(p), '缺少文件 ' + f)) continue;
  const size = fs.statSync(p).size;
  ok(size > 0, f + ' 为空');
  total += size;
  info(f.padEnd(16) + kb(size));
}
ok(total < 24 * 1024 * 1024, 'public/data 体积过大：' + (total / 1048576).toFixed(1) + ' MB（上限 24 MB）');
info('合计 ' + (total / 1048576).toFixed(2) + ' MB');
if (fails.length) finish();

// ───────────── meta.json ─────────────
section('meta.json');
const meta = JSON.parse(fs.readFileSync(path.join(OUT, 'meta.json'), 'utf8'));
ok(Number.isFinite(meta.waterLevel), 'meta.waterLevel 无效');
ok(meta.sources && /OpenStreetMap/.test(meta.sources.osm || '') && /SRTM/.test(meta.sources.dem || ''), 'meta.sources 缺少 OpenStreetMap / SRTM 署名');
ok(Array.isArray(meta.roadClasses) && meta.roadClasses.length > 0, 'meta.roadClasses 缺失');
ok(Array.isArray(meta.roadNames), 'meta.roadNames 缺失');
ok(meta.counts && typeof meta.counts === 'object', 'meta.counts 缺失');
const P = meta.patch;
if (ok(P && P.w > 1 && P.h > 1 && P.cell > 0, 'meta.patch 无效')) {
  ok(P.nx * P.subdiv === P.w - 1 && P.nz * P.subdiv === P.h - 1, 'patch 网格数与 subdiv 不一致');
  ok(Math.abs(P.x0 + (P.w - 1) * P.cell - P.x1) < 0.01 && Math.abs(P.z0 + (P.h - 1) * P.cell - P.z1) < 0.01, 'patch 范围与网格数不一致');
  ok(P.x0 > -HALF && P.x1 < HALF && P.z0 > -HALF && P.z1 < HALF, 'patch 超出世界范围');
  const coarse = (W.size / (W.terrainN - 1)) * 2;
  for (const n of ['x0', 'x1', 'z0', 'z1']) {
    const k = (P[n] + HALF) / coarse;
    ok(Math.abs(k - Math.round(k)) < 1e-6, 'patch.' + n + ' 未对齐到粗网格');
  }
  info('盆地补丁 ' + P.w + '×' + P.h + ' @ ' + P.cell.toFixed(2) + ' m，范围 x[' + P.x0.toFixed(0) + ',' + P.x1.toFixed(0) + '] z[' + P.z0.toFixed(0) + ',' + P.z1.toFixed(0) + ']');
}
info('水位 ' + meta.waterLevel + ' m，生成时间 ' + meta.generatedAt);

// ───────────── 栅格 ─────────────
section('栅格');
function pngSize(file) {
  const b = fs.readFileSync(path.join(OUT, file));
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((v, i) => b[i] === v)) return null;
  if (b.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
}
const lc = pngSize('landcover.png');
ok(lc && lc.w === W.landcoverN && lc.h === W.landcoverN, 'landcover.png 尺寸应为 ' + W.landcoverN + '×' + W.landcoverN);
const sdfPng = pngSize('lake-sdf.png');
ok(sdfPng && sdfPng.w === meta.sdf.n && sdfPng.h === meta.sdf.n, 'lake-sdf.png 尺寸应为 ' + meta.sdf.n + '×' + meta.sdf.n);
const mm = pngSize('minimap.png');
ok(mm && mm.w === W.minimapN && mm.h === W.minimapN, 'minimap.png 尺寸应为 ' + W.minimapN + '×' + W.minimapN);

function i16Array(file) {
  const b = fs.readFileSync(path.join(OUT, file));
  return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
const terrain = i16Array('terrain.bin');
ok(terrain.length === W.terrainN * W.terrainN, 'terrain.bin 尺寸应为 ' + W.terrainN + '² 个采样');
const patch = i16Array('patch.bin');
ok(patch.length === P.w * P.h, 'patch.bin 尺寸应为 ' + P.w + '×' + P.h + ' 个采样');
let tMin = Infinity;
let tMax = -Infinity;
for (let i = 0; i < terrain.length; i++) {
  const v = terrain[i];
  if (v < tMin) tMin = v;
  if (v > tMax) tMax = v;
}
info('地形高程 ' + (tMin * 0.1).toFixed(1) + ' ~ ' + (tMax * 0.1).toFixed(1) + ' m');
ok(tMax * 0.1 < 900, '地形最高点异常（> 900 m）');
ok(meta.waterLevel > tMin * 0.1 && meta.waterLevel < tMax * 0.1, '水位不在地形高程范围内');

// 湖面面积与湖心水深
if (sdfPng) {
  const sdf = PNG.sync.read(fs.readFileSync(path.join(OUT, 'lake-sdf.png')));
  let inside = 0;
  for (let i = 0; i < sdf.width * sdf.height; i++) if (sdf.data[i * 4] < 128) inside++;
  const px = (P.x1 - P.x0) / sdf.width;
  const area = (inside * px * px) / 1e6;
  info('湖面面积（盆地范围内）约 ' + area.toFixed(2) + ' km²');
  ok(area > 3 && area < 9, '湖面面积异常：' + area.toFixed(2) + ' km²（合理范围 3~9）');
}
{
  const cx = 820;
  const cz = -990;
  const i = Math.round((cx - P.x0) / P.cell);
  const j = Math.round((cz - P.z0) / P.cell);
  const h = patch[j * P.w + i] * 0.1;
  ok(h < meta.waterLevel, '湖心（' + cx + ',' + cz + '）地面高于水位：' + h.toFixed(1) + ' m');
  info('湖心地面 ' + h.toFixed(1) + ' m，水深 ' + (meta.waterLevel - h).toFixed(1) + ' m');
}

// ───────────── 二进制矢量 ─────────────
section('二进制矢量');
function reader(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 0;
  return {
    get pos() {
      return p;
    },
    u8: () => dv.getUint8(p++),
    u16: () => {
      const v = dv.getUint16(p, true);
      p += 2;
      return v;
    },
    i16: () => {
      const v = dv.getInt16(p, true);
      p += 2;
      return v;
    },
    u32: () => {
      const v = dv.getUint32(p, true);
      p += 4;
      return v;
    },
    skip: (n) => {
      p += n;
    },
    done: () => p === buf.byteLength,
  };
}

// 树木树种数与运行期 vegetation.ts 保持一致
let speciesCount = 0;
{
  const src = fs.readFileSync(path.join(ROOT, 'src/world/vegetation.ts'), 'utf8');
  const m = src.match(/const SPECIES: Species\[\] = \[([\s\S]*?)\n\];/);
  speciesCount = m ? (m[1].match(/name: '/g) || []).length : 0;
  ok(speciesCount > 0, '无法从 src/world/vegetation.ts 解析树种数');
}

{
  const buf = fs.readFileSync(path.join(OUT, 'roads.bin'));
  ok(buf.toString('latin1', 0, 4) === 'XHRD', 'roads.bin 魔数错误');
  const r = reader(buf);
  r.skip(4);
  const n = r.u32();
  ok(n === meta.counts.roads, 'roads.bin 条数 ' + n + ' 与 meta.counts.roads ' + meta.counts.roads + ' 不一致');
  let badCls = 0;
  let short = 0;
  let badName = 0;
  let pts = 0;
  for (let i = 0; i < n; i++) {
    const cls = r.u8();
    r.u8();
    const ni = r.u16();
    const cnt = r.u16();
    if (cls >= meta.roadClasses.length) badCls++;
    if (cnt < 2) short++;
    if (ni !== 0xffff && ni >= meta.roadNames.length) badName++;
    pts += cnt;
    r.skip(cnt * 4);
  }
  ok(r.done(), 'roads.bin 解析后仍有剩余字节（文件被截断或格式不符）');
  ok(badCls === 0, 'roads.bin 有 ' + badCls + ' 条道路等级越界');
  ok(short === 0, 'roads.bin 有 ' + short + ' 条道路点数不足 2');
  ok(badName === 0, 'roads.bin 有 ' + badName + ' 条道路名称索引越界');
  info('道路 ' + n + ' 条，' + pts + ' 个节点');
}

{
  const buf = fs.readFileSync(path.join(OUT, 'buildings.bin'));
  ok(buf.toString('latin1', 0, 4) === 'XHBD', 'buildings.bin 魔数错误');
  const r = reader(buf);
  r.skip(4);
  const n = r.u32();
  ok(n === meta.counts.buildings, 'buildings.bin 条数 ' + n + ' 与 meta.counts.buildings ' + meta.counts.buildings + ' 不一致');
  let bad = 0;
  let zeroH = 0;
  for (let i = 0; i < n; i++) {
    const h = r.u8();
    r.skip(3);
    const cnt = r.u16();
    if (cnt < 3) bad++;
    if (h === 0) zeroH++;
    r.skip(cnt * 4);
  }
  ok(r.done(), 'buildings.bin 解析后仍有剩余字节');
  ok(bad === 0, 'buildings.bin 有 ' + bad + ' 栋建筑轮廓点数不足 3');
  ok(zeroH === 0, 'buildings.bin 有 ' + zeroH + ' 栋建筑高度为 0');
  info('建筑 ' + n + ' 栋');
}

{
  const buf = fs.readFileSync(path.join(OUT, 'water.bin'));
  ok(buf.toString('latin1', 0, 4) === 'XHWT', 'water.bin 魔数错误');
  const r = reader(buf);
  r.skip(4);
  const n = r.u32();
  ok(n === meta.counts.waterDecals, 'water.bin 条数 ' + n + ' 与 meta.counts.waterDecals ' + meta.counts.waterDecals + ' 不一致');
  let bad = 0;
  const kinds = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const kind = r.u8();
    r.u8();
    r.i16();
    r.u16();
    const nr = r.u16();
    if (kind > 2 || nr < 1) bad++;
    else kinds[kind]++;
    for (let k = 0; k < nr; k++) {
      const cnt = r.u16();
      if (cnt < (kind === 2 ? 2 : 3)) bad++;
      r.skip(cnt * 4);
    }
  }
  ok(r.done(), 'water.bin 解析后仍有剩余字节');
  ok(bad === 0, 'water.bin 有 ' + bad + ' 项格式异常');
  info('水体 ' + n + ' 项：面 ' + kinds[0] + ' / 湖 ' + kinds[1] + ' / 河道线 ' + kinds[2]);
}

{
  const buf = fs.readFileSync(path.join(OUT, 'trees.bin'));
  ok(buf.toString('latin1', 0, 4) === 'XHTR', 'trees.bin 魔数错误');
  const r = reader(buf);
  r.skip(4);
  const n = r.u32();
  ok(n === meta.counts.trees, 'trees.bin 条数 ' + n + ' 与 meta.counts.trees ' + meta.counts.trees + ' 不一致');
  let badSp = 0;
  let zeroSize = 0;
  for (let i = 0; i < n; i++) {
    r.skip(4);
    const sp = r.u8();
    const size = r.u8();
    r.skip(2);
    if (sp >= speciesCount) badSp++;
    if (size === 0) zeroSize++;
  }
  ok(r.done(), 'trees.bin 解析后仍有剩余字节');
  ok(badSp === 0, 'trees.bin 有 ' + badSp + ' 棵树木树种越界（上限 ' + speciesCount + '）');
  ok(zeroSize === 0, 'trees.bin 有 ' + zeroSize + ' 棵树木尺寸为 0');
  info('树木 ' + n + ' 棵，树种 ' + speciesCount + ' 类');
}

// ───────────── JSON ─────────────
section('JSON');
const inWorld = (x, z) => Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) <= HALF && Math.abs(z) <= HALF;

{
  const bridges = JSON.parse(fs.readFileSync(path.join(OUT, 'bridges.json'), 'utf8'));
  ok(Array.isArray(bridges) && bridges.length === meta.counts.bridges, 'bridges.json 条数与 meta.counts.bridges 不一致');
  let bad = 0;
  const kinds = { arch: 0, flat: 0, elevated: 0 };
  for (const b of bridges) {
    if (!(b.kind in kinds) || !Array.isArray(b.pts) || b.pts.length < 2 || !(b.len > 0)) bad++;
    else for (const p of b.pts) if (!inWorld(p[0], p[1])) bad++;
    if (b.kind in kinds) kinds[b.kind]++;
  }
  ok(bad === 0, 'bridges.json 有 ' + bad + ' 项异常');
  info('桥梁 ' + bridges.length + ' 座：拱桥 ' + kinds.arch + ' / 平桥 ' + kinds.flat + ' / 高架 ' + kinds.elevated);
}

{
  const lms = JSON.parse(fs.readFileSync(path.join(OUT, 'landmarks.json'), 'utf8'));
  ok(Array.isArray(lms) && lms.length === meta.counts.landmarks, 'landmarks.json 条数与 meta.counts.landmarks 不一致');
  const ids = new Set();
  let bad = 0;
  let badGeo = 0;
  const featured = [];
  for (const l of lms) {
    if (!l.id || ids.has(l.id) || !l.name || !l.desc) bad++;
    ids.add(l.id);
    if (!inWorld(l.x, l.z) || !(l.cam && l.cam.dist > 0)) bad++;
    const [px, pz] = project(l.lat, l.lon);
    if (Math.hypot(px - l.x, pz - l.z) > 1) badGeo++;
    if (Number.isInteger(l.featured) && l.featured >= 0) featured.push(l.featured);
  }
  ok(bad === 0, 'landmarks.json 有 ' + bad + ' 项字段异常或 id 重复');
  ok(badGeo === 0, 'landmarks.json 有 ' + badGeo + ' 项经纬度与平面坐标不一致（> 1 m）');
  for (const id of ['baidi', 'sudi', 'nanshanlu', 'leifengta']) ok(ids.has(id), '缺少地标 ' + id);
  // 界面用 1~9 数字键直达精选地标
  ok(featured.length === 9 && new Set(featured).size === 9 && featured.every((v) => v >= 0 && v <= 8), '精选地标应为 9 个且序号 0~8 不重复，实际 ' + featured.length + ' 个');
  info('地标 ' + lms.length + ' 个，精选 ' + featured.length + ' 个');
}

finish();

function finish() {
  console.log('');
  if (fails.length) {
    console.log('✗ 未通过 ' + fails.length + ' / ' + checks + ' 项检查');
    for (const f of fails) console.log('  - ' + f);
    process.exit(1);
  }
  console.log('✓ 全部通过（' + checks + ' 项检查）');
  process.exit(0);
}
