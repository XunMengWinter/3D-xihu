import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { W } from '../src/config';
import { parseBuildings, parseRoads, parseTrees, parseWater } from '../src/data/loader';
import type { Bridge, Landmark, Meta, WorldData } from '../src/data/loader';
import { HeightField } from '../src/world/heightfield';

const DIR = fileURLToPath(new URL('../public/data/', import.meta.url));

export function readDataFile(name: string): Buffer {
  return fs.readFileSync(DIR + name);
}

export function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

let cached: { data: WorldData; hf: HeightField } | null = null;

/** 用 public/data 下的真实烘焙数据构造 WorldData（Node 环境，无 DOM / fetch）。 */
export function loadTestWorld(): { data: WorldData; hf: HeightField } {
  if (cached) return cached;
  const meta = JSON.parse(readDataFile('meta.json').toString('utf8')) as Meta;
  const sdfPng = PNG.sync.read(readDataFile('lake-sdf.png'));
  const sdf = new Uint8Array(sdfPng.width * sdfPng.height);
  for (let i = 0; i < sdf.length; i++) sdf[i] = sdfPng.data[i * 4];
  const data: WorldData = {
    meta,
    terrain: new Int16Array(toArrayBuffer(readDataFile('terrain.bin'))),
    patch: new Int16Array(toArrayBuffer(readDataFile('patch.bin'))),
    sdf,
    sdfSize: sdfPng.width,
    landcover: new Uint8ClampedArray(0),
    landcoverSize: W.landcoverN,
    roads: parseRoads(toArrayBuffer(readDataFile('roads.bin')), meta),
    buildings: parseBuildings(toArrayBuffer(readDataFile('buildings.bin'))),
    water: parseWater(toArrayBuffer(readDataFile('water.bin'))),
    bridges: JSON.parse(readDataFile('bridges.json').toString('utf8')) as Bridge[],
    landmarks: JSON.parse(readDataFile('landmarks.json').toString('utf8')) as Landmark[],
    trees: parseTrees(toArrayBuffer(readDataFile('trees.bin'))),
    minimap: null as unknown as HTMLImageElement,
  };
  cached = { data, hf: new HeightField(data) };
  return cached;
}
