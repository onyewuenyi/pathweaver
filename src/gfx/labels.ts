import * as THREE from 'three';
import { cleanStat, type TreeModel, type TreeNode } from '../data/model';
import type { Build } from '../state/build';
import type { Camera } from './camera';
import { BLEND, COMMON_GLSL, shared } from './shared';

const FAMILY = '"Cinzel Variable", "Cinzel", "Trajan Pro", Georgia, serif';
/** Text height in CSS pixels. Labels keep this size on screen whatever the zoom. */
const SIZE = { notable: 11, keystone: 12.5 } as const;
/** Letter spacing, in em. */
const TRACK = 0.07;
/** Empty border around each name in the atlas, in CSS pixels: room for the outline. */
const PAD = 4;
/** Atlas row height in CSS pixels. */
const ROW = 24;
/** Gap between a node's frame and its name, in CSS pixels. */
const DROP = 5;
/** Cell size of the overlap grid, in CSS pixels. */
const CELL = 64;
/** Notables are named once their frame is at least this many CSS pixels across. */
const NOTABLE_MIN_PX = 13;
/** A search this broad no longer singles nodes out, so its matches get no special treatment. */
const MATCH_LIMIT = 500;

const TINT = { base: 0, allocated: 1, path: 2, focus: 3 } as const;

const VERT = /* glsl */ `
${COMMON_GLSL}
attribute vec4 iPos;    // x, y, frame radius, 1 = keystone
attribute vec4 iUv;     // rect in the atlas
attribute vec2 iDim;    // width, height in CSS pixels
attribute vec2 iState;  // opacity, tint
varying vec2 vUv;
varying vec4 vRect;
varying float vAlpha;
varying float vTint;
varying float vKey;

void main() {
  vAlpha = iState.x;
  vTint = iState.y;
  vKey = iPos.w;
  vRect = iUv;
  vec2 corner = position.xy * 0.5 + 0.5;
  vUv = mix(iUv.xy, iUv.zw, corner);
  if (vAlpha < 0.004) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 c = toClip(iPos.xy).xy;
  vec2 px = (c * vec2(0.5, -0.5) + 0.5) * uRes;
  vec2 tl = vec2(px.x - iDim.x * 0.5, px.y + iPos.z * uZoom * 1.08 + ${DROP.toFixed(1)} - ${PAD.toFixed(1)});
  // whole device pixels, or the text goes soft
  tl = floor(tl * uDpr + 0.5) / uDpr;
  vec2 p = tl + corner * iDim;
  gl_Position = vec4((p / uRes * 2.0 - 1.0) * vec2(1.0, -1.0), 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
${COMMON_GLSL}
uniform sampler2D tAtlas;
uniform vec2 uTexel;   // one CSS pixel, in atlas uv
uniform float uFade;
varying vec2 vUv;
varying vec4 vRect;
varying float vAlpha;
varying float vTint;
varying float vKey;

float ink(vec2 off) {
  return texture2D(tAtlas, clamp(vUv + off * uTexel, vRect.xy, vRect.zw)).r;
}

void main() {
  float t = ink(vec2(0.0));
  // a dark outline grown from the glyphs themselves keeps names legible over the tree
  float near = ink(vec2(1.1, 0.0)) + ink(vec2(-1.1, 0.0)) + ink(vec2(0.0, 1.1)) + ink(vec2(0.0, -1.1))
             + ink(vec2(0.8, 0.8)) + ink(vec2(-0.8, 0.8)) + ink(vec2(0.8, -0.8)) + ink(vec2(-0.8, -0.8));
  float far = ink(vec2(2.4, 0.0)) + ink(vec2(-2.4, 0.0)) + ink(vec2(0.0, 2.4)) + ink(vec2(0.0, -2.4))
            + ink(vec2(1.7, 1.7)) + ink(vec2(-1.7, 1.7)) + ink(vec2(1.7, -1.7)) + ink(vec2(-1.7, -1.7));
  float halo = clamp(near * 0.55 + far * 0.22, 0.0, 1.0);

  vec3 col = mix(vec3(0.725, 0.678, 0.573), vec3(0.863, 0.769, 0.541), vKey);
  col = mix(col, vec3(1.0, 0.89, 0.64), clamp(vTint, 0.0, 1.0));
  col = mix(col, vec3(0.80, 0.92, 1.0), clamp(vTint - 1.0, 0.0, 1.0));
  col = mix(col, vec3(1.0), clamp(vTint - 2.0, 0.0, 1.0));

  float a = max(t, halo * 0.86);
  float reveal = smoothstep(1.7, 2.7, uTime - uIntro);
  gl_FragColor = vec4(col * t, a) * vAlpha * uFade * reveal;
}
`;

interface Glyph {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** Size on screen, CSS pixels. */
  w: number;
  h: number;
}

/** What the view is drawing attention to: these nodes are named before any other. */
export interface LabelFocus {
  pinned: TreeNode | null;
  hovered: TreeNode | null;
  path: readonly TreeNode[];
  matches: ReadonlySet<number> | null;
}

/**
 * Names under notables and keystones, drawn on the GPU from one baked atlas so they cost a single
 * draw call however many are on screen. Text keeps a constant size, so it reads at every zoom; when
 * names would collide, the more important one is shown and the other fades out.
 */
export class LabelLayer {
  readonly mesh: THREE.Mesh;
  /** Set true to hide every name (e.g. while an overlay covers the tree). */
  hidden = false;

  private material: THREE.ShaderMaterial;
  private nodes: TreeNode[];
  private slotOf = new Map<number, number>();
  private uv: Float32Array;
  private dim: Float32Array;
  private state: Float32Array;
  private target: Float32Array;
  private tint: Float32Array;
  private attrUv: THREE.InstancedBufferAttribute;
  private attrDim: THREE.InstancedBufferAttribute;
  private attrState: THREE.InstancedBufferAttribute;

  private glyphs = new Map<string, Glyph>();
  private texture: THREE.DataTexture | null = null;
  private bakedDpr = 0;
  private baking = false;
  private fade = 0;
  private sig = '';
  private dirty = true;
  private grid = new Map<number, number[]>();
  private rects: number[] = [];
  /** Screen boxes of the names currently shown, with the node each belongs to. */
  private hits: { x0: number; y0: number; x1: number; y1: number; node: TreeNode }[] = [];

  constructor(
    private model: TreeModel,
    private build: Build,
  ) {
    this.nodes = model.nodeList.filter((n) => n.kind === 'notable' || n.kind === 'keystone');
    const count = this.nodes.length;
    const pos = new Float32Array(count * 4);
    this.nodes.forEach((n, i) => {
      this.slotOf.set(n.id, i);
      pos.set([n.x, n.y, n.radius, n.kind === 'keystone' ? 1 : 0], i * 4);
    });
    this.uv = new Float32Array(count * 4);
    this.dim = new Float32Array(count * 2);
    this.state = new Float32Array(count * 2);
    this.target = new Float32Array(count);
    this.tint = new Float32Array(count);

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 4));
    this.attrUv = new THREE.InstancedBufferAttribute(this.uv, 4);
    this.attrDim = new THREE.InstancedBufferAttribute(this.dim, 2);
    this.attrState = new THREE.InstancedBufferAttribute(this.state, 2);
    this.attrState.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iUv', this.attrUv);
    geo.setAttribute('iDim', this.attrDim);
    geo.setAttribute('iState', this.attrState);
    geo.instanceCount = count;

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { ...shared, tAtlas: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) }, uFade: { value: 0 } },
      ...BLEND,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 40;
    this.mesh.visible = false;

    build.on((e) => {
      if (e.type === 'loadout') return;
      // a class can rename nodes
      if (e.type === 'class' || e.type === 'load') this.assign();
      this.dirty = true;
    });
  }

  /** Something the names depend on changed outside the build (hover, pin, search). */
  invalidate() {
    this.dirty = true;
  }

  // ------------------------------------------------------------------ atlas

  private textOf(n: TreeNode, name = this.build.view(n).name) {
    return cleanStat(name);
  }

  /**
   * Draw every name once into a single-channel texture. Done in strips with a pause between them,
   * so neither the canvas nor the pixel readback is ever large and the first frames stay smooth.
   */
  private async bake(dpr: number, maxSize: number) {
    this.baking = true;
    try {
      await document.fonts.load(`600 ${SIZE.keystone}px ${FAMILY}`);
    } catch {
      // the fallback face still reads; nothing to do
    }
    // every name any class can give a labelled node
    const wanted = new Map<string, { text: string; key: 0 | 1 }>();
    const want = (n: TreeNode, name: string) => {
      const text = this.textOf(n, name);
      const key = n.kind === 'keystone' ? 1 : 0;
      if (text) wanted.set(`${key}|${text}`, { text, key });
    };
    for (const n of this.nodes) {
      want(n, n.name);
      for (const c of this.model.classes) {
        const o = c.overrides.get(n.id);
        if (o?.name) want(n, o.name);
      }
    }

    let scale = dpr;
    for (;;) {
      const width = scale > 1 ? 4096 : 2048;
      const rowPx = Math.ceil(ROW * scale);
      const pad = Math.ceil(PAD * scale);
      const scratch = document.createElement('canvas');
      scratch.width = width;
      scratch.height = rowPx;
      const ctx = scratch.getContext('2d', { willReadFrequently: true })!;
      const style = (key: 0 | 1) => {
        const px = (key ? SIZE.keystone : SIZE.notable) * scale;
        ctx.font = `600 ${px}px ${FAMILY}`;
        if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${(TRACK * px).toFixed(2)}px`;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff';
      };

      // shelf packing: rows of one height, filled left to right
      const placed: { id: string; text: string; key: 0 | 1; x: number; row: number; w: number }[] = [];
      let x = 0;
      let row = 0;
      for (const key of [0, 1] as const) {
        style(key);
        for (const [id, g] of wanted) {
          if (g.key !== key) continue;
          const w = Math.min(width, Math.ceil(ctx.measureText(g.text).width) + pad * 2);
          if (x + w > width) {
            x = 0;
            row++;
          }
          placed.push({ id, text: g.text, key, x, row, w });
          x += w;
        }
      }
      const rows = row + 1;
      const height = rows * rowPx;
      if (height > maxSize && scale > 1) {
        scale = 1; // an old GPU with small textures: bake at half the sharpness instead
        continue;
      }

      const data = new Uint8Array(width * height);
      const perStrip = 8;
      scratch.height = perStrip * rowPx;
      let at = 0;
      for (let r0 = 0; r0 < rows; r0 += perStrip) {
        const stripRows = Math.min(perStrip, rows - r0);
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, width, scratch.height);
        let key: 0 | 1 | -1 = -1;
        for (; at < placed.length && placed[at].row < r0 + stripRows; at++) {
          const p = placed[at];
          if (p.key !== key) style((key = p.key));
          ctx.fillText(p.text, p.x + pad, (p.row - r0 + 0.5) * rowPx + scale * 0.5, width - pad * 2);
        }
        const img = ctx.getImageData(0, 0, width, stripRows * rowPx).data;
        for (let i = 0, j = r0 * rowPx * width; i < img.length; i += 4, j++) data[j] = img[i];
        await new Promise((r) => setTimeout(r, 0));
      }
      scratch.width = scratch.height = 0;

      this.glyphs.clear();
      for (const p of placed) {
        this.glyphs.set(p.id, {
          u0: p.x / width,
          v0: (p.row * rowPx) / height,
          u1: (p.x + p.w) / width,
          v1: ((p.row + 1) * rowPx) / height,
          w: p.w / scale,
          h: rowPx / scale,
        });
      }
      const tex = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType);
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.unpackAlignment = 1;
      tex.colorSpace = THREE.NoColorSpace;
      tex.needsUpdate = true;
      this.texture?.dispose();
      this.texture = tex;
      this.material.uniforms.tAtlas.value = tex;
      (this.material.uniforms.uTexel.value as THREE.Vector2).set(scale / width, scale / height);
      break;
    }
    this.bakedDpr = dpr;
    this.baking = false;
    this.assign();
    this.mesh.visible = true;
    this.dirty = true;
  }

  /** Point every node at the atlas entry for the name it has under the current class. */
  private assign() {
    if (!this.glyphs.size) return;
    this.nodes.forEach((n, i) => {
      const g = this.glyphs.get(`${n.kind === 'keystone' ? 1 : 0}|${this.textOf(n)}`);
      this.uv.set(g ? [g.u0, g.v0, g.u1, g.v1] : [0, 0, 0, 0], i * 4);
      this.dim.set(g ? [g.w, g.h] : [0, 0], i * 2);
    });
    this.attrUv.needsUpdate = true;
    this.attrDim.needsUpdate = true;
  }

  // ------------------------------------------------------------------ frame

  /**
   * @param inView nodes on or near the screen, from the view's spatial grid
   */
  update(dt: number, cam: Camera, renderer: THREE.WebGLRenderer, focus: LabelFocus, inView: (padWorld: number) => TreeNode[]) {
    const dpr = shared.uDpr.value;
    if (!this.baking && dpr !== this.bakedDpr) void this.bake(dpr, renderer.capabilities.maxTextureSize);

    const k = 1 - Math.exp(-dt * 9);
    this.fade += ((this.hidden ? 0 : 1) - this.fade) * k;
    this.material.uniforms.uFade.value = this.fade;
    if (!this.mesh.visible) return;

    const sig = `${cam.x.toFixed(1)}|${cam.y.toFixed(1)}|${cam.zoom.toFixed(4)}|${cam.width}|${cam.height}`;
    if (this.dirty || sig !== this.sig) {
      this.sig = sig;
      this.dirty = false;
      this.layout(cam, focus, inView);
    }

    // ease every name toward shown or hidden
    const { state, target, tint } = this;
    const kt = 1 - Math.exp(-dt * 14);
    let changed = false;
    for (let i = 0; i < target.length; i++) {
      const a = state[i * 2];
      const to = target[i];
      if (a !== to) {
        const next = Math.abs(to - a) < 0.01 ? to : a + (to - a) * k;
        state[i * 2] = next;
        changed = true;
      }
      const c = state[i * 2 + 1];
      if (c !== tint[i]) {
        // a name that is not visible yet can take its colour at once
        state[i * 2 + 1] = a < 0.02 || Math.abs(tint[i] - c) < 0.01 ? tint[i] : c + (tint[i] - c) * kt;
        changed = true;
      }
    }
    if (changed) this.attrState.needsUpdate = true;
  }

  /** Decide which names fit: most important first, and none may overlap one already placed. */
  private layout(cam: Camera, focus: LabelFocus, inView: (padWorld: number) => TreeNode[]) {
    const { build, target, tint, grid, rects } = this;
    target.fill(0);
    grid.clear();
    rects.length = 0;
    this.hits.length = 0;

    const zoom = cam.zoom;
    const onPath = new Set<number>();
    for (const p of focus.path) onPath.add(p.id);
    const matches = focus.matches && focus.matches.size <= MATCH_LIMIT ? focus.matches : null;
    // further out, names get more room, so the tree is annotated rather than buried
    const gapX = 6 + Math.min(1, Math.max(0, (0.3 - zoom) / 0.3)) * 16;
    const gapY = 1 + Math.min(1, Math.max(0, (0.3 - zoom) / 0.3)) * 5;

    const picks: { i: number; n: TreeNode; score: number; quiet: boolean }[] = [];
    for (const n of inView(110 / zoom)) {
      const i = this.slotOf.get(n.id);
      if (i === undefined || this.dim[i * 2] === 0) continue;
      const focused = n === focus.pinned || n === focus.hovered;
      const allocated = build.allocated.has(n.id);
      const path = onPath.has(n.id);
      const match = matches?.has(n.id) ?? false;
      const keystone = n.kind === 'keystone';
      // a notable is only named unprompted once it is big enough to be told from its neighbours
      if (!focused && !allocated && !path && !match && !keystone && n.radius * zoom * 2 < NOTABLE_MIN_PX) continue;
      let score = keystone ? 300 : 100;
      if (allocated) score += 500;
      if (match) score += 400;
      if (path) score += 600;
      if (focused) score += 2000;
      if (this.state[i * 2] > 0.2) score += 45; // keep what is already showing, so panning does not flicker
      score += ((Math.imul(n.id, 2654435761) >>> 0) / 4294967296) * 30;
      tint[i] = focused ? TINT.focus : path ? TINT.path : allocated ? TINT.allocated : TINT.base;
      // while a search has the tree dimmed, the names of everything it did not find step back too
      picks.push({ i, n, score, quiet: !!matches && !match && !focused && !path && !allocated });
    }
    picks.sort((a, b) => b.score - a.score);

    for (const { i, n, quiet } of picks) {
      const s = cam.worldToScreen(n.x, n.y);
      const w = this.dim[i * 2] - PAD * 2 + gapX * 2;
      const h = this.dim[i * 2 + 1] - PAD * 2 + gapY * 2;
      const x0 = s.x - w / 2;
      const y0 = s.y + n.radius * zoom * 1.08 + DROP - gapY;
      if (x0 > cam.width || y0 > cam.height || x0 + w < 0 || y0 + h < 0) continue;
      if (this.collides(x0, y0, x0 + w, y0 + h)) continue;
      const r = rects.length;
      rects.push(x0, y0, x0 + w, y0 + h);
      for (let cy = Math.floor(y0 / CELL); cy <= Math.floor((y0 + h) / CELL); cy++) {
        for (let cx = Math.floor(x0 / CELL); cx <= Math.floor((x0 + w) / CELL); cx++) {
          const key = cy * 4096 + cx;
          const cell = grid.get(key);
          if (cell) cell.push(r);
          else grid.set(key, [r]);
        }
      }
      target[i] = quiet ? 0.3 : 1;
      this.hits.push({ x0: x0 + gapX - 3, y0: y0 + gapY - 2, x1: x0 + w - gapX + 3, y1: y0 + h - gapY + 2, node: n });
    }
  }

  /** The node whose name is under a screen point, so a name can be hovered and clicked like its node. */
  hit(sx: number, sy: number): TreeNode | null {
    if (!this.mesh.visible || this.fade < 0.5) return null;
    for (const r of this.hits) if (sx >= r.x0 && sx <= r.x1 && sy >= r.y0 && sy <= r.y1) return r.node;
    return null;
  }

  private collides(x0: number, y0: number, x1: number, y1: number) {
    const { grid, rects } = this;
    for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        const cell = grid.get(cy * 4096 + cx);
        if (!cell) continue;
        for (const r of cell) if (x0 < rects[r + 2] && x1 > rects[r] && y0 < rects[r + 3] && y1 > rects[r + 1]) return true;
      }
    }
    return false;
  }
}
