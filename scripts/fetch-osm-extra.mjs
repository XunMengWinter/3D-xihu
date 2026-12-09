// 补充抓取：OSM map 接口只返回 bbox 内有节点的 way，导致大型关系（钱塘江、西湖风景名胜区等）
// 的成员缺失、环无法闭合。这里按 ID 批量补齐重要关系缺失的成员 way 及其节点。
// 用法：node scripts/fetch-osm-extra.mjs
import fs from 'node:fs';
import path from 'node:path';
import { CACHE } from './world.mjs';

const UA = 'xihu-3d/1.0 (west lake 3d scene; build-time data fetch)';
const dir = path.join(CACHE, 'osm');
const BATCH = 720;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WANT = (t) =>
  t.type === 'multipolygon' &&
  (t.natural === 'water' || t.natural === 'wood' || t.landuse === 'forest' || t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'grass' || t.natural === 'grassland' || ['residential', 'commercial', 'retail', 'industrial'].includes(t.landuse) || t.name === '杭州西湖风景名胜区');

const waysOut = path.join(dir, 'extra_ways.xml');
const nodesOut = path.join(dir, 'extra_nodes.xml');
if (fs.existsSync(waysOut) && fs.existsSync(nodesOut)) {
  console.log('extra OSM data cached');
  process.exit(0);
}

const nodes = new Set();
const ways = new Set();
const wanted = new Set();
for (const f of fs.readdirSync(dir).filter((x) => /^tile_.*\.xml$/.test(x))) {
  const t = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const m of t.matchAll(/<node id="(\d+)"/g)) nodes.add(m[1]);
  for (const m of t.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
    ways.add(m[1]);
    for (const g of m[2].matchAll(/<nd ref="(\d+)"/g)) nodes.add(g[1]);
  }
  for (const m of t.matchAll(/<relation id="(\d+)"[^>]*>([\s\S]*?)<\/relation>/g)) {
    const tags = {};
    for (const g of m[2].matchAll(/<tag k="([^"]*)" v="([^"]*)"\/>/g)) tags[g[1]] = g[2];
    if (!WANT(tags)) continue;
    for (const g of m[2].matchAll(/<member type="way" ref="(\d+)"/g)) if (!ways.has(g[1])) wanted.add(g[1]);
  }
}
console.log('missing member ways to fetch:', wanted.size);

async function get(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) return await res.text();
    if (res.status === 404 || res.status === 410) return '';
    console.warn('HTTP', res.status, 'retry', attempt);
    await sleep(4000 * attempt);
  }
  throw new Error('failed: ' + url);
}
function chunks(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

const wayBodies = [];
const needNodes = new Set();
for (const batch of chunks([...wanted], BATCH)) {
  const t = await get('https://api.openstreetmap.org/api/0.6/ways?ways=' + batch.join(','));
  for (const m of t.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
    wayBodies.push(m[0]);
    for (const g of m[2].matchAll(/<nd ref="(\d+)"/g)) if (!nodes.has(g[1])) needNodes.add(g[1]);
  }
  await sleep(1100);
}
console.log('fetched ways:', wayBodies.length, '| missing nodes:', needNodes.size);

const nodeBodies = [];
for (const batch of chunks([...needNodes], BATCH)) {
  const t = await get('https://api.openstreetmap.org/api/0.6/nodes?nodes=' + batch.join(','));
  const body = t.replace(/<\?xml[^>]*\?>|<osm[^>]*>|<\/osm>/g, '').trim();
  if (body) nodeBodies.push(body);
  await sleep(1100);
}
fs.writeFileSync(waysOut, '<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6">\n' + wayBodies.join('\n') + '\n</osm>\n');
fs.writeFileSync(nodesOut, '<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6">\n' + nodeBodies.join('\n') + '\n</osm>\n');
console.log('saved', wayBodies.length, 'ways,', nodeBodies.length, 'nodes');
