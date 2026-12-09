import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { HALF } from '../src/config';
import { CameraController, landmarkPose } from '../src/camera/controller';
import type { Landmark } from '../src/data/loader';
import { loadTestWorld } from './world';

beforeAll(() => {
  vi.stubGlobal('window', { addEventListener: () => {} });
});

function makeController() {
  const { hf } = loadTestWorld();
  const camera = new THREE.PerspectiveCamera(52, 16 / 9, 2, 30000);
  const dom = { addEventListener: () => {}, setPointerCapture: () => {} } as unknown as HTMLElement;
  return { camera, hf, ctl: new CameraController(camera, dom, hf) };
}

describe('landmarkPose', () => {
  const { data, hf } = loadTestWorld();

  it('机位与地标的距离、方位、仰角符合设定', () => {
    for (const l of data.landmarks) {
      const { pos, look } = landmarkPose(l, hf);
      expect(look.x).toBe(l.x);
      expect(look.z).toBe(l.z);
      const b = (l.cam.bearing * Math.PI) / 180;
      const e = (l.cam.el * Math.PI) / 180;
      expect(pos.x - l.x).toBeCloseTo(Math.sin(b) * Math.cos(e) * l.cam.dist, 3);
      expect(pos.z - l.z).toBeCloseTo(-Math.cos(b) * Math.cos(e) * l.cam.dist, 3);
      expect(pos.y).toBeGreaterThanOrEqual(hf.groundAt(pos.x, pos.z) + 6 - 1e-6);
      expect(pos.y).toBeLessThan(look.y + l.cam.dist + 1);
    }
  });

  it('缺少机位参数时不会崩溃', () => {
    const fake = { id: 'x', name: 'x', group: 'x', x: 820, z: -990, lat: 0, lon: 0, cam: { dist: 300, bearing: 90, el: 30 }, desc: '', featured: -1 } as Landmark;
    const { pos } = landmarkPose(fake, hf);
    expect(pos.x).toBeGreaterThan(820);
    expect(pos.y).toBeGreaterThan(data.meta.waterLevel);
  });
});

describe('CameraController 轨道模式', () => {
  it('相机位于以目标为球心的球面上并朝向目标', () => {
    const { camera, hf, ctl } = makeController();
    ctl.target.set(820, hf.groundAt(820, -990), -990);
    ctl.dist = 1500;
    ctl.az = 0.6;
    ctl.el = 0.5;
    ctl.update(0.016);
    const expected = new THREE.Vector3(820 + 1500 * Math.cos(0.5) * Math.sin(0.6), ctl.target.y + 1500 * Math.sin(0.5), -990 + 1500 * Math.cos(0.5) * Math.cos(0.6));
    expect(camera.position.distanceTo(expected)).toBeLessThan(1e-3);
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const toTarget = ctl.target.clone().sub(camera.position).normalize();
    expect(dir.dot(toTarget)).toBeGreaterThan(0.999);
  });

  it('仰角与距离被限制在有效范围内', () => {
    const { ctl } = makeController();
    ctl.el = 9;
    ctl.dist = 1e9;
    ctl.update(0.016);
    expect(ctl.el).toBeLessThanOrEqual(1.5);
    expect(ctl.dist).toBe(9000);
    ctl.el = -3;
    ctl.update(0.016);
    expect(ctl.el).toBeGreaterThanOrEqual(0.03);
  });

  it('目标点不会移出世界范围', () => {
    const { ctl } = makeController();
    ctl.target.set(99999, 0, -99999);
    ctl.update(0.016);
    expect(ctl.target.x).toBe(HALF);
    expect(ctl.target.z).toBe(-HALF);
  });

  it('相机不会钻入地面或水面以下', () => {
    const { camera, hf, ctl } = makeController();
    ctl.target.set(-4338, hf.groundAt(-4338, -2746), -2746);
    ctl.dist = 15;
    ctl.el = 0.03;
    ctl.update(0.016);
    expect(camera.position.y).toBeGreaterThanOrEqual(hf.groundAt(camera.position.x, camera.position.z) + 3 - 1e-6);
  });
});

describe('CameraController 飞行与跳转', () => {
  it('flyTo 在时长内平滑到位，结束后切回轨道模式并回调', () => {
    const { camera, hf, ctl } = makeController();
    ctl.target.set(0, 0, 0);
    ctl.update(0.016);
    const pos = new THREE.Vector3(900, 260, -1200);
    const look = new THREE.Vector3(897, hf.groundAt(897, -1945), -1945);
    let done = 0;
    ctl.flyTo(pos, look, 1, () => done++);
    expect(ctl.busy).toBe(true);
    for (let i = 0; i < 5; i++) ctl.update(0.1);
    expect(done).toBe(0);
    for (let i = 0; i < 8; i++) ctl.update(0.1);
    expect(done).toBe(1);
    expect(ctl.busy).toBe(false);
    expect(camera.position.distanceTo(pos)).toBeLessThan(1e-3);
    expect(ctl.mode).toBe('orbit');
    expect(ctl.target.x).toBeCloseTo(look.x, 3);
    expect(ctl.target.z).toBeCloseTo(look.z, 3);
  });

  it('飞行途中相机保持在地面以上', () => {
    const { camera, hf, ctl } = makeController();
    ctl.target.set(820, hf.groundAt(820, -990), -990);
    ctl.dist = 300;
    ctl.el = 0.4;
    ctl.update(0.016);
    ctl.flyTo(new THREE.Vector3(-4338, 600, -2746), new THREE.Vector3(-4338, 300, -2746), 1);
    for (let i = 0; i < 12; i++) {
      ctl.update(0.1);
      expect(camera.position.y).toBeGreaterThanOrEqual(hf.groundAt(camera.position.x, camera.position.z) + 4 - 1e-6);
    }
  });

  it('切换到飞行模式后保持朝向，静止时位置不变', () => {
    const { camera, ctl } = makeController();
    ctl.target.set(820, 10, -990);
    ctl.dist = 800;
    ctl.el = 0.5;
    ctl.az = 0.3;
    ctl.update(0.016);
    let mode = '';
    ctl.onModeChange = (m) => (mode = m);
    const before = camera.position.clone();
    const dirBefore = camera.getWorldDirection(new THREE.Vector3());
    ctl.setMode('fly');
    expect(ctl.mode).toBe('fly');
    expect(mode).toBe('fly');
    for (let i = 0; i < 10; i++) ctl.update(0.016);
    expect(camera.position.distanceTo(before)).toBeLessThan(1e-3);
    expect(camera.getWorldDirection(new THREE.Vector3()).dot(dirBefore)).toBeGreaterThan(0.999);
  });

  it('飞行模式限制在世界范围与高度上限内', () => {
    const { camera, ctl } = makeController();
    ctl.setMode('fly');
    camera.position.set(99999, 99999, -99999);
    ctl.update(0.016);
    expect(camera.position.x).toBe(HALF);
    expect(camera.position.z).toBe(-HALF);
    expect(camera.position.y).toBeLessThanOrEqual(4000);
  });
});
