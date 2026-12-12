import * as THREE from 'three';
import type { AtlasJson } from '../data/types';

export interface Atlas {
  tex: THREE.Texture;
  frames: Map<string, { x: number; y: number; w: number; h: number }>;
  w: number;
  h: number;
}

const loader = new THREE.TextureLoader();

export async function loadTexture(url: string, mipmaps = true): Promise<THREE.Texture> {
  const tex = await loader.loadAsync(url);
  tex.flipY = false; // keep atlas pixel coordinates: v = y / height
  tex.colorSpace = THREE.NoColorSpace;
  tex.premultiplyAlpha = true;
  tex.generateMipmaps = mipmaps;
  tex.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export async function loadAtlas(name: string, base = 'tree/assets/'): Promise<Atlas> {
  const [json, tex] = await Promise.all([
    fetch(`${base}${name}.json`).then((r) => r.json() as Promise<AtlasJson>),
    loadTexture(`${base}${name}.webp`),
  ]);
  const frames = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const [k, v] of Object.entries(json.frames)) frames.set(k, v.frame);
  return { tex, frames, w: json.meta.size.w, h: json.meta.size.h };
}

/** UV rect [u0, v0, u1, v1] for a frame, inset to avoid bleeding into neighbours. */
export function uvRect(atlas: Atlas, key: string, inset = 0.5): [number, number, number, number] | null {
  const f = atlas.frames.get(key);
  if (!f) return null;
  return [(f.x + inset) / atlas.w, (f.y + inset) / atlas.h, (f.x + f.w - inset) / atlas.w, (f.y + f.h - inset) / atlas.h];
}
