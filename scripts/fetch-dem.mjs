// 下载 Skadi SRTM 1 弧秒高程（N30E120）到 data-cache/N30E120.hgt。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CACHE } from './world.mjs';

const URL = 'https://s3.amazonaws.com/elevation-tiles-prod/skadi/N30/N30E120.hgt.gz';
const out = path.join(CACHE, 'N30E120.hgt');
fs.mkdirSync(CACHE, { recursive: true });
if (fs.existsSync(out) && fs.statSync(out).size === 3601 * 3601 * 2) {
  console.log('DEM cached:', out);
} else {
  const res = await fetch(URL);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const gz = Buffer.from(await res.arrayBuffer());
  const buf = zlib.gunzipSync(gz);
  if (buf.length !== 3601 * 3601 * 2) throw new Error('unexpected hgt size ' + buf.length);
  fs.writeFileSync(out, buf);
  console.log('DEM saved:', out, (buf.length / 1048576).toFixed(1) + ' MB');
}
