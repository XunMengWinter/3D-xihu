import * as THREE from 'three';
import { HALF, clamp } from '../config';
import type { HeightField } from '../world/heightfield';
import type { Landmark } from '../data/loader';

export type CameraMode = 'orbit' | 'fly';

interface FlyAnim {
  t: number;
  dur: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromLook: THREE.Vector3;
  toLook: THREE.Vector3;
  lift: number;
  onDone?: () => void;
}

const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();

export function landmarkPose(lm: Landmark, hf: HeightField): { pos: THREE.Vector3; look: THREE.Vector3 } {
  const gy = hf.groundAt(lm.x, lm.z);
  const look = new THREE.Vector3(lm.x, gy + 8, lm.z);
  const b = (lm.cam.bearing * Math.PI) / 180;
  const e = (lm.cam.el * Math.PI) / 180;
  const pos = new THREE.Vector3(lm.x + Math.sin(b) * Math.cos(e) * lm.cam.dist, gy + Math.sin(e) * lm.cam.dist, lm.z - Math.cos(b) * Math.cos(e) * lm.cam.dist);
  const minY = hf.groundAt(pos.x, pos.z) + 6;
  if (pos.y < minY) pos.y = minY;
  return { pos, look };
}

export class CameraController {
  mode: CameraMode = 'orbit';
  readonly target = new THREE.Vector3();
  dist = 1400;
  az = 0.5;
  el = 0.5;
  yaw = 0;
  pitch = 0;
  speed = 160;
  enabled = true;
  onModeChange?: (m: CameraMode) => void;

  private readonly vel = new THREE.Vector3();
  private readonly keys = new Set<string>();
  private drag: { x: number; y: number; button: number; shift: boolean } | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private anim: FlyAnim | null = null;

  constructor(readonly camera: THREE.PerspectiveCamera, private readonly dom: HTMLElement, private readonly hf: HeightField) {
    dom.addEventListener('pointerdown', this.onDown);
    dom.addEventListener('pointermove', this.onMove);
    dom.addEventListener('pointerup', this.onUp);
    dom.addEventListener('pointercancel', this.onUp);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', () => this.keys.clear());
  }

  private readonly onDown = (e: PointerEvent) => {
    if (!this.enabled) return;
    this.dom.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.anim = null;
    if (this.pointers.size === 1) this.drag = { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey };
    else if (this.pointers.size === 2) {
      this.drag = null;
      this.pinch = this.pinchDist();
    }
  };

  private pinchDist(): number {
    const p = [...this.pointers.values()];
    return p.length < 2 ? 0 : Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
  }

  private readonly onMove = (e: PointerEvent) => {
    if (!this.enabled) return;
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;
    if (this.pointers.size === 2) {
      const d = this.pinchDist();
      if (this.pinch > 0 && d > 0) {
        const k = this.pinch / d;
        if (this.mode === 'orbit') this.dist = clamp(this.dist * k, 15, 9000);
        else this.speed = clamp(this.speed * (1 / k), 20, 2000);
      }
      this.pinch = d;
      return;
    }
    if (!this.drag) return;
    if (this.mode === 'orbit') {
      if (this.drag.button === 2 || this.drag.shift) {
        const s = this.dist * 0.0016;
        const sin = Math.sin(this.az);
        const cos = Math.cos(this.az);
        this.target.x += (-cos * dx - sin * dy) * s;
        this.target.z += (sin * dx - cos * dy) * s;
      } else {
        this.az -= dx * 0.005;
        this.el = clamp(this.el + dy * 0.004, 0.03, 1.5);
      }
    } else {
      this.yaw -= dx * 0.003;
      this.pitch = clamp(this.pitch - dy * 0.003, -1.45, 1.45);
    }
  };

  private readonly onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) this.drag = null;
    this.pinch = 0;
  };

  private readonly onWheel = (e: WheelEvent) => {
    if (!this.enabled) return;
    e.preventDefault();
    this.anim = null;
    const d = clamp(e.deltaY, -240, 240);
    if (this.mode === 'orbit') this.dist = clamp(this.dist * Math.exp(d * 0.0012), 15, 9000);
    else this.speed = clamp(this.speed * Math.exp(-d * 0.001), 20, 2000);
  };

  private readonly onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
    if (e.type === 'keydown') {
      this.keys.add(e.code);
      if (e.code === 'KeyF') this.setMode(this.mode === 'orbit' ? 'fly' : 'orbit');
    } else this.keys.delete(e.code);
  };

  setMode(m: CameraMode): void {
    if (m === this.mode) return;
    if (m === 'fly') {
      const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.yaw = e.y;
      this.pitch = e.x;
    } else {
      const dir = this.camera.getWorldDirection(tmp);
      let t = 40;
      for (let i = 0; i < 60; i++) {
        const p = tmp2.copy(this.camera.position).addScaledVector(dir, t);
        if (p.y <= this.hf.groundAt(p.x, p.z)) break;
        t *= 1.15;
      }
      const tp = tmp2.copy(this.camera.position).addScaledVector(dir, Math.min(t, 1600));
      this.setOrbitFromPose(this.camera.position, new THREE.Vector3(clamp(tp.x, -HALF, HALF), 0, clamp(tp.z, -HALF, HALF)));
    }
    this.mode = m;
    this.vel.set(0, 0, 0);
    this.onModeChange?.(m);
  }

  private setOrbitFromPose(pos: THREE.Vector3, look: THREE.Vector3): void {
    this.target.set(clamp(look.x, -HALF, HALF), this.hf.groundAt(look.x, look.z), clamp(look.z, -HALF, HALF));
    const ox = pos.x - this.target.x;
    const oy = pos.y - this.target.y;
    const oz = pos.z - this.target.z;
    this.dist = clamp(Math.hypot(ox, oy, oz), 15, 9000);
    this.el = clamp(Math.asin(clamp(oy / this.dist, -1, 1)), 0.03, 1.5);
    this.az = Math.atan2(ox, oz);
  }

  flyTo(pos: THREE.Vector3, look: THREE.Vector3, duration?: number, onDone?: () => void): void {
    const fromPos = this.camera.position.clone();
    const fromLook = this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(300).add(fromPos);
    const d = fromPos.distanceTo(pos);
    this.anim = { t: 0, dur: duration ?? clamp(d / 900, 2.2, 4.5), fromPos, toPos: pos.clone(), fromLook, toLook: look.clone(), lift: clamp(d * 0.12, 0, 260), onDone };
  }

  get busy(): boolean {
    return this.anim !== null;
  }

  /** 阴影与流式加载的焦点。 */
  getFocus(out: THREE.Vector3): THREE.Vector3 {
    if (this.mode === 'orbit') return out.copy(this.target);
    return out.copy(this.camera.position).addScaledVector(this.camera.getWorldDirection(tmp), Math.min(260, this.dist));
  }

  update(dt: number): void {
    const cam = this.camera;
    if (this.anim) {
      const a = this.anim;
      a.t = Math.min(1, a.t + dt / a.dur);
      const t = a.t;
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const p = tmp.copy(a.fromPos).lerp(a.toPos, e);
      p.y += Math.sin(Math.PI * e) * a.lift;
      const minY = this.hf.groundAt(p.x, p.z) + 4;
      if (p.y < minY) p.y = minY;
      const l = tmp2.copy(a.fromLook).lerp(a.toLook, e);
      cam.position.copy(p);
      cam.lookAt(l);
      if (t >= 1) {
        this.anim = null;
        this.setOrbitFromPose(a.toPos, a.toLook);
        if (this.mode !== 'orbit') this.setMode('orbit');
        a.onDone?.();
      }
      return;
    }
    if (!this.enabled) return;
    const k = this.keys;
    const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const right = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const up = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0);
    const fast = k.has('ShiftLeft') || k.has('ShiftRight') ? 2.6 : 1;

    if (this.mode === 'orbit') {
      const sin = Math.sin(this.az);
      const cos = Math.cos(this.az);
      const sp = Math.max(40, this.dist * 0.7) * dt * fast;
      this.target.x = clamp(this.target.x + (-sin * fwd + cos * right) * sp, -HALF, HALF);
      this.target.z = clamp(this.target.z + (-cos * fwd - sin * right) * sp, -HALF, HALF);
      this.target.y = this.hf.groundAt(this.target.x, this.target.z);
      if (up) this.el = clamp(this.el + up * dt * 0.8, 0.03, 1.5);
      this.dist = clamp(this.dist, 15, 9000);
      this.el = clamp(this.el, 0.03, 1.5);
      const ce = Math.cos(this.el);
      const se = Math.sin(this.el);
      cam.position.set(this.target.x + this.dist * ce * sin, this.target.y + this.dist * se, this.target.z + this.dist * ce * cos);
      const minY = this.hf.groundAt(cam.position.x, cam.position.z) + 3;
      if (cam.position.y < minY) cam.position.y = minY;
      cam.lookAt(this.target);
    } else {
      const cp = Math.cos(this.pitch);
      const dir = tmp.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
      const rgt = tmp2.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const sp = this.speed * fast;
      const want = new THREE.Vector3().addScaledVector(dir, fwd * sp).addScaledVector(rgt, right * sp);
      want.y += up * sp * 0.7;
      this.vel.lerp(want, 1 - Math.exp(-dt * 6));
      cam.position.addScaledVector(this.vel, dt);
      cam.position.x = clamp(cam.position.x, -HALF, HALF);
      cam.position.z = clamp(cam.position.z, -HALF, HALF);
      const minY = this.hf.groundAt(cam.position.x, cam.position.z) + 2.5;
      if (cam.position.y < minY) cam.position.y = minY;
      cam.position.y = Math.min(cam.position.y, 4000);
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    }
  }
}
