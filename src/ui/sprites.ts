import type { AtlasJson } from '../data/types';
import type { NodeKind } from '../data/model';
import { h } from './dom';

const BASE = 'tree/assets/';
type Frame = { x: number; y: number; w: number; h: number };

let sheet: { frames: Map<string, Frame>; w: number; h: number } | null = null;

export async function loadSkillSheet() {
  const json = (await fetch(`${BASE}skills.json`).then((r) => r.json())) as AtlasJson;
  sheet = { frames: new Map(Object.entries(json.frames).map(([k, v]) => [k, v.frame])), w: json.meta.size.w, h: json.meta.size.h };
}

/** A round skill icon cut from the shared atlas with CSS. */
export function skillIcon(icon: string, kind: NodeKind, size: number): HTMLElement {
  const el = h('i', { class: 'skill-icon', style: { width: `${size}px`, height: `${size}px` } });
  const prefer = kind === 'keystone' ? 'keystone' : kind === 'notable' ? 'notable' : 'normal';
  let f: Frame | undefined;
  for (const p of [prefer, 'notable', 'normal', 'keystone']) {
    f = sheet?.frames.get(`${p}Active:${icon}`);
    if (f) break;
  }
  if (!f || !sheet) {
    el.classList.add('blank');
    return el;
  }
  const k = size / f.w;
  el.style.backgroundImage = `url(${BASE}skills.webp)`;
  el.style.backgroundSize = `${sheet.w * k}px ${sheet.h * k}px`;
  el.style.backgroundPosition = `${-f.x * k}px ${-f.y * k}px`;
  return el;
}

const thumbs = new Map<string, Promise<string | null>>();
const atlasJson = new Map<string, Promise<AtlasJson | null>>();
let chain: Promise<unknown> = Promise.resolve();

/**
 * Small portrait cut from a class background atlas (index 0 = class, 1..n = ascendancies).
 * The atlases are 3000px+ so each is decoded once, straight to thumbnail size, one at a time.
 */
export function classThumb(className: string, index: number, size = 320): Promise<string | null> {
  const key = `${className}:${index}`;
  if (thumbs.has(key)) return thumbs.get(key)!;
  const name = className.toLowerCase();
  if (!atlasJson.has(name)) {
    atlasJson.set(
      name,
      fetch(`${BASE}background-${name}.json`)
        .then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? (r.json() as Promise<AtlasJson>) : null))
        .catch(() => null),
    );
  }
  const job = (chain = chain.then(async () => {
    const json = await atlasJson.get(name)!;
    const f = json?.frames[`class${className}:Class${index}`]?.frame;
    if (!f) return null;
    try {
      const blob = await fetch(`${BASE}background-${name}.webp`).then((r) => r.blob());
      const bmp = await createImageBitmap(blob, f.x, f.y, f.w, f.h, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      canvas.getContext('2d')!.drawImage(bmp, 0, 0);
      bmp.close();
      const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/webp', 0.86));
      return out ? URL.createObjectURL(out) : null;
    } catch {
      return null;
    }
  })) as Promise<string | null>;
  thumbs.set(key, job);
  return job;
}

/** <img> that fades in once its thumbnail is ready. */
export function thumbImg(className: string, index: number): HTMLImageElement {
  const img = h('img', { alt: '', draggable: 'false' });
  void classThumb(className, index).then((url) => {
    if (!url) return;
    img.onload = () => img.classList.add('ready');
    img.src = url;
  });
  return img;
}
