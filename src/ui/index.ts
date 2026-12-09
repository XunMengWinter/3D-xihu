import * as THREE from 'three';
import { HALF, W } from '../config';
import type { Landmark } from '../data/loader';
import type { HeightField } from '../world/heightfield';
import type { CameraController, CameraMode } from '../camera/controller';
import type { Weather } from '../world/environment';

export interface AppApi {
  landmarks: Landmark[];
  camera: THREE.PerspectiveCamera;
  controller: CameraController;
  hf: HeightField;
  minimap: HTMLImageElement;
  flyToLandmark(id: string): void;
  flyToPoint(x: number, z: number): void;
  setHour(h: number): void;
  setWeather(w: Weather): void;
  setQuality(q: string): void;
  setMode(m: CameraMode): void;
  setLabels(on: boolean): void;
  getState(): { hour: number; weather: Weather; quality: string; mode: CameraMode; labels: boolean };
}

const LABEL_H: Record<string, number> = { 塔阁: 62, 堤桥: 8, 湖中: 9, 寺院: 16, 园景: 11, 街巷: 9, 山峦: 26 };
const HOUR_PRESETS: [string, number][] = [
  ['清晨', 6.3],
  ['上午', 9.5],
  ['正午', 12.5],
  ['黄昏', 17.7],
  ['夜晚', 20.5],
];
const fmtHour = (h: number) => {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
};

export class UI {
  private readonly root: HTMLElement;
  private readonly labelRoot: HTMLElement;
  private readonly labels = new Map<string, { el: HTMLElement; lm: Landmark; y: number }>();
  private readonly lmButtons = new Map<string, HTMLButtonElement>();
  private activeId: string | null = null;
  private labelsOn = true;
  private readonly v = new THREE.Vector3();
  private minimapCtx: CanvasRenderingContext2D | null = null;
  private infoEl!: HTMLElement;
  private hourOut!: HTMLElement;
  private hourRange!: HTMLInputElement;
  private fpsEl!: HTMLElement;
  private fpsAcc = 0;
  private fpsN = 0;
  private fpsT = 0;

  constructor(private readonly app: AppApi) {
    this.root = document.getElementById('ui')!;
    this.labelRoot = document.getElementById('labels')!;
    this.buildLandmarks();
    this.buildControls();
    this.buildInfo();
    this.buildMinimap();
    this.buildMisc();
    this.buildLabels();
    this.bindKeys();
    this.sync();
  }

  progress(p: number, label: string): void {
    const fill = document.getElementById('loading-fill');
    const text = document.getElementById('loading-text');
    if (fill) fill.style.width = Math.round(p * 100) + '%';
    if (text) text.textContent = label + ' ' + Math.round(p * 100) + '%';
  }

  done(): void {
    const el = document.getElementById('loading');
    if (!el) return;
    el.classList.add('done');
    setTimeout(() => el.remove(), 1000);
  }

  private buildLandmarks(): void {
    const aside = document.createElement('aside');
    aside.className = 'panel landmarks';
    aside.innerHTML = '<header><h1>西湖</h1><p>实时 3D 探索 · 点击地标跳转</p></header><div class="search"><input type="search" placeholder="搜索地标…" /></div><div class="groups"></div>';
    this.root.appendChild(aside);
    const groups = aside.querySelector('.groups') as HTMLElement;
    const byGroup = new Map<string, Landmark[]>();
    for (const lm of this.app.landmarks) {
      if (!byGroup.has(lm.group)) byGroup.set(lm.group, []);
      byGroup.get(lm.group)!.push(lm);
    }
    for (const [g, list] of byGroup) {
      const title = document.createElement('div');
      title.className = 'group-title';
      title.textContent = g;
      groups.appendChild(title);
      for (const lm of list) {
        const b = document.createElement('button');
        b.className = 'lm';
        b.dataset.name = lm.name;
        b.innerHTML = (lm.featured >= 0 ? `<span class="key">${lm.featured + 1}</span>` : '<span class="dot"></span>') + `<span>${lm.name}</span>`;
        b.addEventListener('click', () => this.app.flyToLandmark(lm.id));
        groups.appendChild(b);
        this.lmButtons.set(lm.id, b);
      }
    }
    const input = aside.querySelector('input') as HTMLInputElement;
    input.addEventListener('input', () => {
      const q = input.value.trim();
      for (const [id, b] of this.lmButtons) b.style.display = !q || b.dataset.name!.includes(q) ? '' : 'none';
    });
  }

  private buildControls(): void {
    const sec = document.createElement('section');
    sec.className = 'panel controls';
    sec.innerHTML = `
      <div class="row"><label>时间</label><div class="hour"><input type="range" min="0" max="24" step="0.05" /><output></output></div></div>
      <div class="row"><span></span><div class="presets">${HOUR_PRESETS.map(([n, h]) => `<button data-hour="${h}">${n}</button>`).join('')}</div></div>
      <div class="row"><label>天气</label><div class="seg"><button data-w="clear">晴</button><button data-w="rain">烟雨</button><button data-w="snow">雪</button></div></div>
      <div class="row"><label>视角</label><div class="seg"><button data-mode="orbit">轨道</button><button data-mode="fly">飞行</button></div></div>
      <div class="row"><label>画质</label><select><option value="auto">自动</option><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></div>
      <div class="row"><label>标签</label><div class="seg"><button data-labels="1">显示</button><button data-labels="0">隐藏</button></div></div>
    `;
    this.root.appendChild(sec);
    this.hourRange = sec.querySelector('input[type=range]') as HTMLInputElement;
    this.hourOut = sec.querySelector('output') as HTMLElement;
    this.hourRange.addEventListener('input', () => this.app.setHour(+this.hourRange.value));
    sec.querySelectorAll<HTMLButtonElement>('[data-hour]').forEach((b) => b.addEventListener('click', () => this.app.setHour(+b.dataset.hour!)));
    sec.querySelectorAll<HTMLButtonElement>('[data-w]').forEach((b) => b.addEventListener('click', () => this.app.setWeather(b.dataset.w as Weather)));
    sec.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => this.app.setMode(b.dataset.mode as CameraMode)));
    sec.querySelectorAll<HTMLButtonElement>('[data-labels]').forEach((b) => b.addEventListener('click', () => this.app.setLabels(b.dataset.labels === '1')));
    const sel = sec.querySelector('select') as HTMLSelectElement;
    sel.addEventListener('change', () => this.app.setQuality(sel.value));
  }

  private buildInfo(): void {
    this.infoEl = document.createElement('div');
    this.infoEl.className = 'panel info';
    this.root.appendChild(this.infoEl);
  }

  showLandmark(lm: Landmark | null): void {
    this.activeId = lm ? lm.id : null;
    for (const [id, b] of this.lmButtons) b.classList.toggle('active', id === this.activeId);
    if (!lm) {
      this.infoEl.classList.remove('show');
      return;
    }
    this.infoEl.innerHTML = `<div class="tag">${lm.group}</div><h2>${lm.name}</h2><p>${lm.desc}</p><div class="actions"><button data-act="next">下一处</button><button data-act="close">关闭</button></div>`;
    this.infoEl.classList.add('show');
    this.infoEl.querySelector('[data-act=next]')?.addEventListener('click', () => this.next());
    this.infoEl.querySelector('[data-act=close]')?.addEventListener('click', () => this.showLandmark(null));
    this.lmButtons.get(lm.id)?.scrollIntoView({ block: 'nearest' });
  }

  next(): void {
    const featured = this.app.landmarks.filter((l) => l.featured >= 0).sort((a, b) => a.featured - b.featured);
    if (!featured.length) return;
    const i = featured.findIndex((l) => l.id === this.activeId);
    this.app.flyToLandmark(featured[(i + 1) % featured.length].id);
  }

  private buildMinimap(): void {
    const wrap = document.createElement('div');
    wrap.className = 'panel minimap';
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 400;
    wrap.appendChild(c);
    this.root.appendChild(wrap);
    this.minimapCtx = c.getContext('2d');
    c.addEventListener('click', (e) => {
      const r = c.getBoundingClientRect();
      const u = (e.clientX - r.left) / r.width;
      const v = (e.clientY - r.top) / r.height;
      this.app.flyToPoint(u * W.size - HALF, v * W.size - HALF);
    });
  }

  private buildMisc(): void {
    const a = document.createElement('footer');
    a.className = 'attribution';
    a.textContent = '地图数据 © OpenStreetMap contributors · 地形 SRTM (NASA/USGS) via AWS Open Data';
    this.root.appendChild(a);
    const h = document.createElement('div');
    h.className = 'hint';
    h.textContent = '拖拽旋转 · 右键或 Shift 拖拽平移 · 滚轮缩放 · WASD 移动 · F 切换轨道/飞行 · 1–9 直达地标';
    this.root.appendChild(h);
    this.fpsEl = document.createElement('div');
    this.fpsEl.className = 'fps';
    this.root.appendChild(this.fpsEl);
  }

  private buildLabels(): void {
    for (const lm of this.app.landmarks) {
      const el = document.createElement('div');
      el.className = 'label' + (lm.featured >= 0 ? ' featured' : '');
      el.textContent = lm.name;
      el.addEventListener('click', () => this.app.flyToLandmark(lm.id));
      this.labelRoot.appendChild(el);
      this.labels.set(lm.id, { el, lm, y: this.app.hf.groundAt(lm.x, lm.z) + (LABEL_H[lm.group] ?? 10) });
    }
  }

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT')) return;
      if (e.key >= '1' && e.key <= '9') {
        const lm = this.app.landmarks.find((l) => l.featured === +e.key - 1);
        if (lm) this.app.flyToLandmark(lm.id);
      } else if (e.code === 'KeyT') {
        const h = this.app.getState().hour;
        const next = HOUR_PRESETS.find(([, hh]) => hh > h + 0.2) ?? HOUR_PRESETS[0];
        this.app.setHour(next[1]);
      } else if (e.code === 'KeyY') {
        const order: Weather[] = ['clear', 'rain', 'snow'];
        this.app.setWeather(order[(order.indexOf(this.app.getState().weather) + 1) % 3]);
      } else if (e.code === 'KeyL') {
        this.app.setLabels(!this.app.getState().labels);
      }
    });
  }

  /** 把控件状态同步到 app 的当前状态（app 状态变化后调用）。 */
  sync(): void {
    const s = this.app.getState();
    this.labelsOn = s.labels;
    this.hourRange.value = String(s.hour);
    this.hourOut.textContent = fmtHour(s.hour);
    this.root.querySelectorAll<HTMLButtonElement>('[data-w]').forEach((b) => b.classList.toggle('on', b.dataset.w === s.weather));
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === s.mode));
    this.root.querySelectorAll<HTMLButtonElement>('[data-labels]').forEach((b) => b.classList.toggle('on', (b.dataset.labels === '1') === s.labels));
    const sel = this.root.querySelector('select') as HTMLSelectElement;
    if (sel.value !== s.quality) sel.value = s.quality;
  }

  update(dt: number): void {
    const cam = this.app.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (const { el, lm, y } of this.labels.values()) {
      if (!this.labelsOn) {
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
        continue;
      }
      const d = Math.hypot(lm.x - cam.position.x, y - cam.position.y, lm.z - cam.position.z);
      this.v.set(lm.x, y, lm.z).project(cam);
      const vis = this.v.z < 1 && Math.abs(this.v.x) < 1.05 && Math.abs(this.v.y) < 1.05 && d < 4200;
      const fade = Math.min(1, Math.max(0, (4200 - d) / 1200)) * (d < 60 ? d / 60 : 1);
      el.style.opacity = vis ? String(fade.toFixed(2)) : '0';
      el.style.pointerEvents = vis && fade > 0.3 ? 'auto' : 'none';
      if (vis) el.style.transform = `translate(-50%, -100%) translate(${((this.v.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-this.v.y * 0.5 + 0.5) * h - 10).toFixed(1)}px)`;
    }

    const ctx = this.minimapCtx;
    if (ctx) {
      const S = 400;
      ctx.drawImage(this.app.minimap, 0, 0, S, S);
      const toPx = (x: number) => ((x + HALF) / W.size) * S;
      ctx.fillStyle = 'rgba(127,200,169,0.95)';
      for (const lm of this.app.landmarks) {
        ctx.beginPath();
        ctx.arc(toPx(lm.x), toPx(lm.z), lm.featured >= 0 ? 4 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      const dir = cam.getWorldDirection(this.v);
      const ang = Math.atan2(dir.x, dir.z);
      const cx = toPx(cam.position.x);
      const cz = toPx(cam.position.z);
      ctx.save();
      ctx.translate(cx, cz);
      ctx.rotate(-ang + Math.PI);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 46, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    this.fpsAcc += dt;
    this.fpsN++;
    this.fpsT += dt;
    if (this.fpsT > 0.5) {
      const fps = this.fpsN / this.fpsAcc;
      this.fpsEl.textContent = `${fps.toFixed(0)} FPS`;
      this.fpsAcc = 0;
      this.fpsN = 0;
      this.fpsT = 0;
    }
  }
}
