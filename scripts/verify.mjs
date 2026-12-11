// 端到端验证：静态服务 dist/，用本机 Chrome 无头模式打开页面，截图并检查控制台错误。
// 用法：node scripts/verify.mjs [名称过滤…]   （需先 npm run build）
// 机位带 veg: false 时隐藏植被，用于拍摄被行道树树冠挡住的沿街立面（仅取景，不改产品行为）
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
  // 历史建筑：北山街西 / 中 / 东段、孤山（文澜阁一带）、孤山西（西泠印社一带）、白堤
  { name: 'beishan-west-noon-clear', q: 'cam=560,45,-2190,630,18,-2300&hour=12&weather=clear' },
  { name: 'beishan-mid-noon-clear', q: 'cam=790,52,-2395,860,18,-2480&hour=12&weather=clear' },
  { name: 'beishan-east-noon-clear', q: 'cam=1500,42,-2590,1435,18,-2690&hour=12&weather=clear' },
  { name: 'beishan-wanghulou-noon-clear', q: 'cam=1650,46,-2655,1589,20,-2742&hour=12&weather=clear' },
  { name: 'beishan-shisanjian-noon-clear', q: 'cam=1185,46,-2600,1250,18,-2710&hour=12&weather=clear' },
  { name: 'beishan-runlu-noon-clear', q: 'cam=1005,46,-2565,1043,18,-2648&hour=12&weather=clear' },
  { name: 'beishan-qinghua-noon-clear', q: 'cam=1120,40,-2610,1158,16,-2670&hour=12&weather=clear' },
  { name: 'gushan-noon-clear', q: 'cam=545,62,-1640,600,20,-1765&hour=12&weather=clear' },
  { name: 'gushan-west-noon-clear', q: 'cam=215,48,-1655,255,18,-1740&hour=12&weather=clear' },
  { name: 'gushan-pinghu-noon-clear', q: 'cam=905,30,-1825,858,14,-1868&hour=12&weather=clear' },
  { name: 'gushan-louwailou-noon-clear', q: 'cam=350,34,-1595,340,18,-1680&hour=12&weather=clear' },
  { name: 'gushan-wenlange-noon-clear', q: 'cam=505,48,-1700,518,20,-1750&hour=12&weather=clear' },
  { name: 'gushan-zhebo-noon-clear', q: 'cam=690,52,-1705,700,18,-1790&hour=12&weather=clear' },
  { name: 'gushan-xiling-noon-clear', q: 'cam=262,42,-1660,262,20,-1730&hour=12&weather=clear' },
  { name: 'gushan-mingjianlou-noon-clear', q: 'cam=880,40,-1840,843,16,-1918&hour=12&weather=clear' },
  { name: 'gushan-linshe-noon-clear', q: 'cam=640,32,-2090,637,16,-2032&hour=12&weather=clear' },
  { name: 'beishan-mid-night-clear', q: 'cam=790,52,-2395,860,18,-2480&hour=20.5&weather=clear' },
  { name: 'beishan-mid-noon-snow', q: 'cam=790,52,-2395,860,18,-2480&hour=12&weather=snow' },
  // 历史建筑：北山街西段（香格里拉、岳王庙、竹素园、秋水山庄、新新饭店、招贤寺、西湖山庄）
  { name: 'r1-xianggelila-noon-clear', q: 'cam=-25,38,-1825,-17,22,-1925&hour=12&weather=clear' },
  { name: 'r1-yuewangmiao-noon-clear', q: 'cam=-236,30,-1808,-212,20,-1885&hour=12&weather=clear' },
  { name: 'r1-yuewangmiao-tomb-noon-clear', q: 'cam=-276,28,-1892,-316,14,-1898&hour=12&weather=clear' },
  { name: 'r1-yuewangmiao-aerial-noon-clear', q: 'cam=-190,150,-1770,-250,15,-1900&hour=12&weather=clear' },
  { name: 'r1-zhusuyuan-noon-clear', q: 'cam=-338,90,-1860,-338,18,-1828&hour=12&weather=clear' },
  { name: 'r1-zhusuyuan-gate-noon-clear', q: 'cam=-330,16,-1848,-330,13,-1836&hour=12&weather=clear', veg: false },
  { name: 'r1-qiushui-noon-clear', q: 'cam=572,28,-2204,548,14,-2246&hour=12&weather=clear' },
  { name: 'r1-xinxin-noon-clear', q: 'cam=642,30,-2238,625,14,-2290&hour=12&weather=clear' },
  { name: 'r1-zhaoxiansi-noon-clear', q: 'cam=527,28,-2194,508,14,-2232&hour=12&weather=clear' },
  { name: 'r1-xihushanzhuang-noon-clear', q: 'cam=335,62,-2175,311,18,-2260&hour=12&weather=clear' },
  // 历史建筑：北山街中段（春润庐、菩提精舍、党史馆、王庄、工业馆、抱青别墅、毓秀庵、省庐、湖畔图书馆、海盐馆）
  { name: 'r2-chunrunlu-noon-clear', q: 'cam=712,32,-2298,688,17,-2322&hour=12&weather=clear' },
  { name: 'r2-puti-dangshi-noon-clear', q: 'cam=778,42,-2368,742,15,-2402&hour=12&weather=clear' },
  { name: 'r2-wangzhuang-noon-clear', q: 'cam=786,30,-2405,752,17,-2432&hour=12&weather=clear' },
  { name: 'r2-gongyeguan-noon-clear', q: 'cam=836,46,-2408,795,16,-2460&hour=12&weather=clear' },
  { name: 'r2-baoqing-noon-clear', q: 'cam=864,26,-2452,837,18,-2480&hour=12&weather=clear' },
  { name: 'r2-yuxiuan-noon-clear', q: 'cam=862,52,-2522,827,18,-2500&hour=12&weather=clear' },
  { name: 'r2-shenglu-noon-clear', q: 'cam=926,32,-2504,895,17,-2534&hour=12&weather=clear' },
  { name: 'r2-hupan-haiyan-noon-clear', q: 'cam=990,46,-2532,955,16,-2578&hour=12&weather=clear' },
  { name: 'r2-aerial-noon-clear', q: 'cam=800,200,-2360,820,12,-2470&hour=12&weather=clear' },
  { name: 'r2-gongyeguan-portal-noon-clear', q: 'cam=820,20,-2434,809,14,-2446&hour=12&weather=clear', veg: false },
  { name: 'r2-wangzhuang-front-noon-clear', q: 'cam=772,26,-2406,753,16,-2431&hour=12&weather=clear' },
  { name: 'r2-shenglu-gate-noon-clear', q: 'cam=915,22,-2504,899,15,-2523&hour=12&weather=clear', veg: false },
  { name: 'r2-puti-paifang-noon-clear', q: 'cam=779,24,-2372,757,14,-2385&hour=12&weather=clear', veg: false },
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
    if (shot.veg === false) await page.evaluate(() => { window.__xihu.vegetation.group.visible = false; });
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
