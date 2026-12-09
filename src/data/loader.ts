import { W, HALF } from '../config';

export interface PatchInfo {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  nx: number;
  nz: number;
  subdiv: number;
  w: number;
  h: number;
  cell: number;
}
export interface Meta {
  generatedAt: string;
  sources: Record<string, string>;
  waterLevel: number;
  patch: PatchInfo;
  sdf: { n: number; range: number };
  counts: Record<string, number>;
  roadNames: string[];
  roadClasses: [string, number][];
}
export interface Road {
  cls: number;
  bridge: boolean;
  elevated: boolean;
  name: string;
  pts: Float32Array;
}
export interface Building {
  h: number;
  style: number;
  roof: number;
  pts: Float32Array;
}
export interface WaterItem {
  kind: number;
  level: number;
  width: number;
  rings: Float32Array[];
}
export interface Bridge {
  name: string;
  kind: 'arch' | 'flat' | 'elevated';
  cls: number;
  width: number;
  len: number;
  pts: number[][];
}
export interface Landmark {
  id: string;
  name: string;
  group: string;
  x: number;
  z: number;
  lat: number;
  lon: number;
  cam: { dist: number; bearing: number; el: number };
  desc: string;
  featured: number;
}
export interface TreeSet {
  count: number;
  x: Uint16Array;
  z: Uint16Array;
  species: Uint8Array;
  size: Uint8Array;
  rot: Uint16Array;
}
export interface WorldData {
  meta: Meta;
  terrain: Int16Array;
  patch: Int16Array;
  sdf: Uint8Array;
  sdfSize: number;
  landcover: Uint8ClampedArray;
  landcoverSize: number;
  roads: Road[];
  buildings: Building[];
  water: WaterItem[];
  bridges: Bridge[];
  landmarks: Landmark[];
  trees: TreeSet;
  minimap: HTMLImageElement;
}

const BASE = import.meta.env.BASE_URL + 'data/';

function reader(buf: ArrayBuffer) {
  const dv = new DataView(buf);
  let p = 0;
  return {
    u8: () => dv.getUint8(p++),
    u16: () => {
      const v = dv.getUint16(p, true);
      p += 2;
      return v;
    },
    i16: () => {
      const v = dv.getInt16(p, true);
      p += 2;
      return v;
    },
    u32: () => {
      const v = dv.getUint32(p, true);
      p += 4;
      return v;
    },
    skip: (n: number) => {
      p += n;
    },
  };
}
const deq = (v: number) => (v / 65535) * W.size - HALF;
function readPts(r: ReturnType<typeof reader>, n: number): Float32Array {
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i * 2] = deq(r.u16());
    out[i * 2 + 1] = deq(r.u16());
  }
  return out;
}

export function parseRoads(buf: ArrayBuffer, meta: Meta): Road[] {
  const r = reader(buf);
  r.skip(4);
  const count = r.u32();
  const out: Road[] = [];
  for (let i = 0; i < count; i++) {
    const cls = r.u8();
    const flags = r.u8();
    const ni = r.u16();
    const n = r.u16();
    out.push({ cls, bridge: (flags & 1) !== 0, elevated: (flags & 2) !== 0, name: ni === 0xffff ? '' : meta.roadNames[ni] || '', pts: readPts(r, n) });
  }
  return out;
}
export function parseBuildings(buf: ArrayBuffer): Building[] {
  const r = reader(buf);
  r.skip(4);
  const count = r.u32();
  const out: Building[] = [];
  for (let i = 0; i < count; i++) {
    const h = r.u8();
    const style = r.u8();
    const roof = r.u8();
    r.u8();
    const n = r.u16();
    out.push({ h, style, roof, pts: readPts(r, n) });
  }
  return out;
}
export function parseWater(buf: ArrayBuffer): WaterItem[] {
  const r = reader(buf);
  r.skip(4);
  const count = r.u32();
  const out: WaterItem[] = [];
  for (let i = 0; i < count; i++) {
    const kind = r.u8();
    r.u8();
    const level = r.i16() / 10;
    const width = r.u16() / 10;
    const nr = r.u16();
    const rings: Float32Array[] = [];
    for (let k = 0; k < nr; k++) rings.push(readPts(r, r.u16()));
    out.push({ kind, level, width, rings });
  }
  return out;
}
export function parseTrees(buf: ArrayBuffer): TreeSet {
  const r = reader(buf);
  r.skip(4);
  const count = r.u32();
  const x = new Uint16Array(count);
  const z = new Uint16Array(count);
  const species = new Uint8Array(count);
  const size = new Uint8Array(count);
  const rot = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    x[i] = r.u16();
    z[i] = r.u16();
    species[i] = r.u8();
    size[i] = r.u8();
    rot[i] = r.u16();
  }
  return { count, x, z, species, size, rot };
}
async function decodePng(res: Response): Promise<{ data: Uint8ClampedArray; size: number }> {
  const bmp = await createImageBitmap(await res.blob());
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  return { data: ctx.getImageData(0, 0, bmp.width, bmp.height).data, size: bmp.width };
}

export async function loadWorld(onProgress: (p: number, label: string) => void): Promise<WorldData> {
  const steps: [string, () => Promise<unknown>][] = [];
  const grab = async <T>(name: string, kind: 'buf' | 'json' | 'png' | 'img'): Promise<T> => {
    const res = await fetch(BASE + name);
    if (!res.ok) throw new Error('加载失败: ' + name);
    if (kind === 'buf') return (await res.arrayBuffer()) as T;
    if (kind === 'json') return (await res.json()) as T;
    if (kind === 'png') return (await decodePng(res)) as T;
    return new Promise<T>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img as T);
      img.onerror = () => reject(new Error('加载失败: ' + name));
      img.src = BASE + name;
    });
  };
  const meta = await grab<Meta>('meta.json', 'json');
  onProgress(0.05, '地形');
  const [terrainBuf, patchBuf] = await Promise.all([grab<ArrayBuffer>('terrain.bin', 'buf'), grab<ArrayBuffer>('patch.bin', 'buf')]);
  onProgress(0.2, '地表覆盖');
  const [lc, sdf] = await Promise.all([grab<{ data: Uint8ClampedArray; size: number }>('landcover.png', 'png'), grab<{ data: Uint8ClampedArray; size: number }>('lake-sdf.png', 'png')]);
  onProgress(0.35, '道路与建筑');
  const [roadsBuf, bldBuf, waterBuf, bridges, landmarks] = await Promise.all([
    grab<ArrayBuffer>('roads.bin', 'buf'),
    grab<ArrayBuffer>('buildings.bin', 'buf'),
    grab<ArrayBuffer>('water.bin', 'buf'),
    grab<Bridge[]>('bridges.json', 'json'),
    grab<Landmark[]>('landmarks.json', 'json'),
  ]);
  onProgress(0.55, '植被');
  const [treesBuf, minimap] = await Promise.all([grab<ArrayBuffer>('trees.bin', 'buf'), grab<HTMLImageElement>('minimap.png', 'img')]);
  onProgress(0.75, '生成场景');
  const sdfR = new Uint8Array(sdf.size * sdf.size);
  for (let i = 0; i < sdfR.length; i++) sdfR[i] = sdf.data[i * 4];
  return {
    meta,
    terrain: new Int16Array(terrainBuf),
    patch: new Int16Array(patchBuf),
    sdf: sdfR,
    sdfSize: sdf.size,
    landcover: lc.data,
    landcoverSize: lc.size,
    roads: parseRoads(roadsBuf, meta),
    buildings: parseBuildings(bldBuf),
    water: parseWater(waterBuf),
    bridges,
    landmarks,
    trees: parseTrees(treesBuf),
    minimap,
  };
}
