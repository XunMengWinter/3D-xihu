// 端到端验证：静态服务 dist/，用本机 Chrome 无头模式打开页面，截图并检查控制台错误。
// 用法：node scripts/verify.mjs [名称过滤…]   （需先 npm run build）
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { ROOT } from './world.mjs';

const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'verification');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream' };

const SHOTS = [
  { name: 'overview-noon-clear', q: 'hour=12&weather=clear' },
  { name: 'overview-dusk-clear', q: 'hour=17.7&weather=clear' },
  { name: 'overview-night-clear', q: 'hour=20.5&weather=clear' },
  { name: 'overview-noon-rain', q: 'hour=12&weather=rain' },
  { name: 'overview-noon-snow', q: 'hour=12&weather=snow' },
  { name: 'baidi-noon-clear', q: 'lm=baidi&hour=12&weather=clear' },
  { name: 'sudi-noon-clear', q: 'lm=sudi&hour=12&weather=clear' },
  { name: 'nanshanlu-dusk-clear', q: 'lm=nanshanlu&hour=17.7&weather=clear' },
  { name: 'nanshanlu-night-clear', q: 'lm=nanshanlu&hour=20.5&weather=clear' },
  { name: 'leifengta-noon-clear', q: 'lm=leifengta&hour=12&weather=clear' },
  { name: 'leifengta-night-clear', q: 'lm=leifengta&hour=20.5&weather=clear' },
  { name: 'baochuta-noon-clear', q: 'lm=baochuta&hour=12&weather=clear' },
  { name: 'chenghuangge-noon-clear', q: 'lm=chenghuangge&hour=12&weather=clear' },
  { name: 'liuheta-noon-clear', q: 'lm=liuheta&hour=12&weather=clear' },
  { name: 'duanqiao-noon-clear', q: 'lm=duanqiao&hour=12&weather=clear' },
  { name: 'santanyinyue-noon-clear', q: 'lm=santanyinyue&hour=12&weather=clear' },
  { name: 'huxinting-noon-clear', q: 'lm=huxinting&hour=12&weather=clear' },
  { name: 'baidi-noon-snow', q: 'lm=baidi&hour=12&weather=snow' },
  { name: 'sudi-noon-rain', q: 'lm=sudi&hour=12&weather=rain' },
  { name: 'leifengta-dawn-clear', q: 'lm=leifengta&hour=6.3&weather=clear' },
];

function serve(port) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(DIST, url === '/' ? 'index.html' : url);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

function variance(buf) {
  const png = PNG.sync.read(Buffer.from(buf));
  let sum = 0;
  let sum2 = 0;
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4 * 7) {
    const l = 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2];
    sum += l;
    sum2 += l * l;
    n++;
  }
  const mean = sum / n;
  return { mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
}

const filters = process.argv.slice(2);
const shots = filters.length ? SHOTS.filter((s) => filters.some((f) => s.name.includes(f))) : SHOTS;
if (!fs.existsSync(DIST)) {
  console.error('未找到 dist/，请先运行 npm run build');
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
const port = 4173 + Math.floor(Math.random() * 400);
const server = await serve(port);
const base = `http://127.0.0.1:${port}/`;
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=metal', '--window-size=1600,900', '--hide-scrollbars'],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});
let failed = 0;
const report = [];
try {
  const page = await browser.newPage();
  const errors = [];
  const requests = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warn') errors.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(base) && !u.startsWith('data:') && !u.startsWith('blob:')) requests.push(u);
  });
  for (const shot of shots) {
    errors.length = 0;
    const t0 = Date.now();
    await page.goto(base + '?' + shot.q + '&q=high', { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction('window.__xihuReady === true', { timeout: 240000, polling: 500 });
    await page.waitForFunction('!document.getElementById(\'loading\')', { timeout: 20000, polling: 200 });
    await page.evaluate(() => new Promise((r) => { let n = 0; const f = () => (++n > 26 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
    const info = await page.evaluate(() => {
      const x = window.__xihu;
      const gl = x.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const veg = x.vegetation.stats();
      return {
        gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
        tris: x.renderer.info.render.triangles,
        calls: x.renderer.info.render.calls,
        programs: x.renderer.info.programs.length,
        veg,
        landmarks: x.landmarks.count,
        buildings: x.buildings.count,
        state: x.app.getState(),
      };
    });
    const buf = await page.screenshot({ type: 'png' });
    const file = path.join(OUT, shot.name + '.png');
    fs.writeFileSync(file, buf);
    const v = variance(buf);
    const ok = errors.length === 0 && v.std > 8;
    if (!ok) failed++;
    report.push({ name: shot.name, ok, std: +v.std.toFixed(1), mean: +v.mean.toFixed(1), ms: Date.now() - t0, errors: errors.slice(0, 6), info });
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${shot.name.padEnd(26)} std=${v.std.toFixed(1)} mean=${v.mean.toFixed(1)} tris=${info.tris} calls=${info.calls} veg=${JSON.stringify(info.veg)} ${Date.now() - t0}ms`);
    for (const e of errors.slice(0, 6)) console.log('     ' + e);
  }
  // 交互回归：地标跳转、天气/时间切换、画质降档
  await page.goto(base + '?q=high', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__xihuReady === true', { timeout: 240000, polling: 500 });
  const inter = await page.evaluate(async () => {
    const x = window.__xihu;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = {};
    x.flyToLandmark('leifengta');
    for (let i = 0; i < 200 && x.controller.busy; i++) await wait(100);
    const lm = x.data.landmarks.find((l) => l.id === 'leifengta');
    out.flyDist = Math.hypot(x.camera.position.x - lm.x, x.camera.position.z - lm.z);
    out.mode = x.controller.mode;
    x.setWeather('snow');
    x.setHour(20.5);
    await wait(2600);
    out.snow = x.env.cur.snow;
    out.night = x.env.cur.night;
    x.setWeather('clear');
    x.setHour(12);
    await wait(2600);
    out.snowAfter = x.env.cur.snow;
    x.app.setQuality('low');
    await wait(300);
    out.quality = x.getQuality();
    return out;
  });
  const interOk = inter.flyDist < 400 && inter.mode === 'orbit' && inter.snow > 0.95 && inter.night > 0.9 && inter.snowAfter < 0.05 && inter.quality === 'low';
  console.log(`${interOk ? 'OK  ' : 'FAIL'} interaction ${JSON.stringify(inter)}`);
  console.log(`外部网络请求：${requests.length}${requests.length ? ' ' + requests.slice(0, 5).join(' ') : ''}`);
  if (!interOk) failed++;
  if (requests.length) failed++;
  report.push({ interaction: inter, interOk, externalRequests: requests });
} catch (e) {
  console.error('验证过程出错：', e);
  failed++;
} finally {
  await browser.close();
  server.close();
}
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(failed ? `存在 ${failed} 项失败` : '全部通过');
process.exit(failed ? 1 : 0);
