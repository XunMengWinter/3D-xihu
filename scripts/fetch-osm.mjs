// 抓取 OSM 官方 API 的 map 分块到 data-cache/osm/（已存在则跳过）。
// 用法：node scripts/fetch-osm.mjs
import fs from 'node:fs';
import path from 'node:path';
import { CACHE, unproject, HALF } from './world.mjs';

const STEP = 0.019;
const MARGIN = 0.002;
const UA = 'xihu-3d/1.0 (west lake 3d scene; build-time data fetch)';
const dir = path.join(CACHE, 'osm');
fs.mkdirSync(dir, { recursive: true });

const [latMin, lonMin] = unproject(-HALF, HALF);
const [latMax, lonMax] = unproject(HALF, -HALF);
const sLat = latMin - MARGIN;
const sLon = lonMin - MARGIN;
const nx = Math.ceil((lonMax - lonMin + MARGIN * 2) / STEP);
const ny = Math.ceil((latMax - latMin + MARGIN * 2) / STEP);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fetched = 0;
let cached = 0;
const manifest = { fetchedAt: new Date().toISOString(), source: 'https://api.openstreetmap.org/api/0.6/map', step: STEP, tiles: [] };

for (let j = 0; j < ny; j++) {
  for (let i = 0; i < nx; i++) {
    const a = sLon + i * STEP;
    const b = sLat + j * STEP;
    const c = Math.min(a + STEP, lonMax + MARGIN);
    const d = Math.min(b + STEP, latMax + MARGIN);
    const name = `tile_${i}_${j}.xml`;
    const file = path.join(dir, name);
    const bbox = [a, b, c, d].map((v) => v.toFixed(5)).join(',');
    manifest.tiles.push({ name, bbox });
    if (fs.existsSync(file) && fs.statSync(file).size > 1000) {
      cached++;
      continue;
    }
    let ok = false;
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      try {
        const res = await fetch(`https://api.openstreetmap.org/api/0.6/map?bbox=${bbox}`, { headers: { 'User-Agent': UA } });
        if (res.status === 200) {
          const text = await res.text();
          if (!text.includes('<osm')) throw new Error('unexpected body');
          fs.writeFileSync(file, text);
          ok = true;
          fetched++;
          process.stdout.write(`\rfetched ${fetched} cached ${cached} (${name})   `);
        } else if (res.status === 400 || res.status === 509) {
          const body = await res.text();
          throw new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`);
        } else {
          console.warn(`\nHTTP ${res.status} for ${name}, retry ${attempt}`);
          await sleep(4000 * attempt);
        }
      } catch (err) {
        console.warn(`\n${name} attempt ${attempt} failed: ${err.message}`);
        await sleep(4000 * attempt);
      }
    }
    if (!ok) {
      console.error(`\nFAILED to fetch ${name} (${bbox})`);
      process.exitCode = 1;
    }
    await sleep(1100);
  }
}
fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`\nOSM tiles: ${fetched} fetched, ${cached} cached, total ${nx * ny}`);
