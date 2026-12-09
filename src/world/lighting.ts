import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { QualitySettings } from '../config';

export interface Lights {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
}

export function createLights(scene: THREE.Scene, quality: QualitySettings): Lights {
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = quality.shadowSize > 0;
  sun.shadow.mapSize.set(quality.shadowSize || 1024, quality.shadowSize || 1024);
  const cam = sun.shadow.camera;
  cam.left = -350;
  cam.right = 350;
  cam.top = 350;
  cam.bottom = -350;
  cam.near = 10;
  cam.far = 3200;
  cam.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.5;
  scene.add(sun);
  scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  scene.add(hemi);
  return { sun, hemi };
}

/** 阴影相机跟随焦点；焦点按 8 m 网格取整以减少阴影抖动。 */
export function updateSunShadow(sun: THREE.DirectionalLight, focus: THREE.Vector3, dir: THREE.Vector3): void {
  const fx = Math.round(focus.x / 8) * 8;
  const fy = Math.round(focus.y / 8) * 8;
  const fz = Math.round(focus.z / 8) * 8;
  sun.target.position.set(fx, fy, fz);
  sun.position.set(fx + dir.x * 1500, fy + dir.y * 1500, fz + dir.z * 1500);
  sun.target.updateMatrixWorld();
}

const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.28 },
    uSaturation: { value: 1.06 },
    uTint: { value: new THREE.Color(1, 1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uSaturation;
    uniform vec3 uTint;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 q = vUv - 0.5;
      float v = smoothstep(0.85, 0.25, length(q));
      c.rgb *= mix(1.0 - uVignette, 1.0, v);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, uSaturation);
      c.rgb *= uTint;
      gl_FragColor = c;
    }
  `,
};

export interface Post {
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  grade: ShaderPass;
  render(): void;
  setSize(w: number, h: number): void;
}

export function createPost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, quality: QualitySettings): Post {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), { type: THREE.HalfFloatType, samples: quality.msaa });
  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(1);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.25, 0.55, 0.9);
  bloom.enabled = quality.bloom;
  composer.addPass(bloom);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  composer.addPass(new OutputPass());
  return {
    composer,
    bloom,
    grade,
    render: () => composer.render(),
    setSize(w: number, h: number) {
      composer.setSize(Math.max(1, w), Math.max(1, h));
    },
  };
}
