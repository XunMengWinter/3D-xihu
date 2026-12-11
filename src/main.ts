import * as THREE from 'three';
import { HALF, LAYER_NO_REFLECT, QUALITY, clamp } from './config';
import type { QualityName, QualitySettings } from './config';
import { loadWorld } from './data/loader';
import type { Landmark } from './data/loader';
import { HeightField } from './world/heightfield';
import { setupTerrainTextures, createTerrain } from './world/terrain';
import { createWater } from './world/water';
import { createSky } from './world/sky';
import { Environment } from './world/environment';
import type { Weather } from './world/environment';
import { createLights, updateSunShadow, createPost } from './world/lighting';
import { createPrecipitation } from './world/weather';
import { U } from './world/uniforms';
import { CameraController, landmarkPose } from './camera/controller';
import type { CameraMode } from './camera/controller';
import { createRoads } from './world/roads';
import { createBuildings } from './world/buildings';
import { createVegetation } from './world/vegetation';
import { createLandmarks } from './world/landmarks';
import { createHeritage } from './world/heritage';
import { UI } from './ui/index';

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  if (params.get('ui') === '0') document.body.classList.add('noui');

  const progress = (p: number, label: string) => {
    const fill = document.getElementById('loading-fill');
    const text = document.getElementById('loading-text');
    if (fill) fill.style.width = Math.round(p * 100) + '%';
    if (text) text.textContent = label + ' ' + Math.round(p * 100) + '%';
  };

  const data = await loadWorld(progress);
  const hf = new HeightField(data);
  progress(0.8, '构建地形');

  const qParam = params.get('q');
  let qualityMode = qParam === 'high' || qParam === 'medium' || qParam === 'low' ? qParam : 'auto';
  let qualityName: QualityName = qualityMode === 'auto' ? 'high' : (qualityMode as QualityName);
  let quality: QualitySettings = QUALITY[qualityName];

  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = quality.shadowSize > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false;
  const basePR = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(basePR * quality.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0xc0dcee, 0.00008);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 2, 30000);
  camera.layers.enable(LAYER_NO_REFLECT);

  setupTerrainTextures(data, renderer.capabilities.getMaxAnisotropy());
  const sky = createSky();
  scene.add(sky.mesh);
  const lights = createLights(scene, quality);
  const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
  const water = createWater(data, hf, quality, camera, buf.x, buf.y);
  scene.add(water.group);
  let terrain = createTerrain(data, quality);
  scene.add(terrain);
  progress(0.9, '构建场景');

  const env = new Environment({ sun: lights.sun, hemi: lights.hemi, fog, sky, waterUniforms: water.uniforms });
  const post = createPost(renderer, scene, camera, quality);
  const precipitation = createPrecipitation();
  scene.add(precipitation.group);
  const controller = new CameraController(camera, canvas, hf);
  progress(0.92, '铺设道路与建筑');
  const roads = createRoads(data, hf);
  scene.add(roads.group);
  const heritage = createHeritage(data, hf);
  scene.add(heritage.group);
  const buildings = createBuildings(data, hf, roads.elevatedPts, heritage.taken);
  scene.add(buildings.group);
  const landmarks = createLandmarks(data, hf);
  scene.add(landmarks.group);
  progress(0.96, '种植树木');
  const vegetation = createVegetation(data, hf, qualityName === 'high');
  scene.add(vegetation.group);

  // 初始机位：湖心上空，自东南向西北俯瞰
  controller.target.set(820, hf.groundAt(820, -990), -990);
  controller.dist = 2500;
  controller.az = 0.45;
  controller.el = 0.42;

  let hour = 10;
  let weather: Weather = 'clear';
  let labelsOn = true;
  env.set(hour, weather, true);

  const app = {
    landmarks: data.landmarks as Landmark[],
    camera,
    controller,
    hf,
    minimap: data.minimap,
    flyToLandmark(id: string) {
      const lm = data.landmarks.find((l) => l.id === id);
      if (!lm) return;
      const { pos, look } = landmarkPose(lm, hf);
      controller.flyTo(pos, look, undefined, () => ui.showLandmark(lm));
    },
    flyToPoint(x: number, z: number) {
      x = clamp(x, -HALF, HALF);
      z = clamp(z, -HALF, HALF);
      const gy = hf.groundAt(x, z);
      controller.flyTo(new THREE.Vector3(x + 260, gy + 320, z + 420), new THREE.Vector3(x, gy, z));
      ui.showLandmark(null);
    },
    setHour(h: number) {
      hour = ((h % 24) + 24) % 24;
      env.set(hour, weather);
      ui.sync();
    },
    setWeather(w: Weather) {
      weather = w;
      env.set(hour, weather);
      ui.sync();
    },
    setQuality(q: string) {
      qualityMode = q;
      applyQuality(q === 'auto' ? 'high' : (q as QualityName));
      ui.sync();
    },
    setMode(m: CameraMode) {
      controller.setMode(m);
      ui.sync();
    },
    setLabels(on: boolean) {
      labelsOn = on;
      ui.sync();
    },
    getState: () => ({ hour, weather, quality: qualityMode, mode: controller.mode, labels: labelsOn }),
  };
  const ui = new UI(app);
  controller.onModeChange = () => ui.sync();

  function applyQuality(name: QualityName): void {
    const prev = quality;
    qualityName = name;
    quality = QUALITY[name];
    renderer.setPixelRatio(basePR * quality.pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    const b = renderer.getDrawingBufferSize(new THREE.Vector2());
    post.setSize(b.x, b.y);
    post.bloom.enabled = quality.bloom;
    renderer.shadowMap.enabled = quality.shadowSize > 0;
    lights.sun.castShadow = quality.shadowSize > 0;
    if (quality.shadowSize > 0 && lights.sun.shadow.mapSize.x !== quality.shadowSize) {
      lights.sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
      lights.sun.shadow.map?.dispose();
      lights.sun.shadow.map = null;
    }
    water.setReflection(quality.reflection, b.x, b.y);
    if (prev.patchStride !== quality.patchStride) {
      scene.remove(terrain);
      terrain.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      terrain = createTerrain(data, quality);
      scene.add(terrain);
    }
  }

  function resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const b = renderer.getDrawingBufferSize(new THREE.Vector2());
    post.setSize(b.x, b.y);
    water.setReflection(quality.reflection, b.x, b.y);
  }
  window.addEventListener('resize', resize);

  // URL 参数（便于自动化验证）
  if (params.has('hour')) hour = clamp(+params.get('hour')!, 0, 24);
  if (params.has('weather')) weather = params.get('weather') as Weather;
  env.set(hour, weather, true);
  if (params.has('cam')) {
    const v = params.get('cam')!.split(',').map(Number);
    if (v.length === 6 && v.every((n) => Number.isFinite(n))) {
      camera.position.set(v[0], v[1], v[2]);
      camera.lookAt(v[3], v[4], v[5]);
      controller.setMode('fly');
    }
  } else if (params.has('lm')) {
    const lm = data.landmarks.find((l) => l.id === params.get('lm'));
    if (lm) {
      const { pos, look } = landmarkPose(lm, hf);
      camera.position.copy(pos);
      camera.lookAt(look);
      controller.setMode('fly');
    }
  }
  ui.sync();

  // 自动画质：连续 2 秒低于 40 fps 则降一档
  let slowTime = 0;
  let acc = 0;
  let frames = 0;
  const focus = new THREE.Vector3();

  let last = performance.now();
  let ready = false;
  function frame(now: number): void {
    const dt = Math.min(0.1, (now - last) / 1000);
    renderer.info.reset();
    last = now;
    U.uTime.value += dt;
    controller.update(dt);
    env.update(dt);
    sky.mesh.position.copy(camera.position);
    precipitation.update(camera);
    controller.getFocus(focus);
    vegetation.update(focus, quality, camera.position.distanceTo(focus));
    roads.update(fog.density, renderer.domElement.height, camera.fov);
    updateSunShadow(lights.sun, focus, env.cur.lightDir);
    renderer.toneMappingExposure = env.cur.exposure;
    post.bloom.strength = env.cur.bloom;
    ui.update(dt);
    post.render();

    if (ready && qualityMode === 'auto' && !document.hidden) {
      acc += dt;
      frames++;
      if (acc >= 0.5) {
        const fps = frames / acc;
        acc = 0;
        frames = 0;
        slowTime = fps < 40 ? slowTime + 0.5 : 0;
        if (slowTime >= 2 && qualityName !== 'low') {
          slowTime = 0;
          applyQuality(qualityName === 'high' ? 'medium' : 'low');
        }
      }
    }
    if (!ready) {
      ready = true;
      ui.done();
      (window as unknown as Record<string, unknown>).__xihuReady = true;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  (window as unknown as Record<string, unknown>).__xihu = { app, data, hf, env, renderer, scene, camera, controller, applyQuality, roads, buildings, landmarks, heritage, vegetation, setHour: app.setHour, setWeather: app.setWeather, flyToLandmark: app.flyToLandmark, getQuality: () => qualityName };
}

boot().catch((err) => {
  console.error(err);
  const text = document.getElementById('loading-text');
  if (text) text.textContent = '加载失败：' + (err instanceof Error ? err.message : String(err));
});
