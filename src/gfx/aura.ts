import { animate, motionValue } from 'motion';
import { vgpuEffect } from 'motion/vgpu';
import { draw, frame, init, storage, surface, type Draw, type Gpu, type StorageBuffer, type Surface } from 'vgpu';
import type { TreeNode } from '../data/model';
import shader from './aura.wgsl';
import type { Camera } from './camera';

/** Most glows drawn at once. */
const MAX = 2048;
/**
 * The match glow exists to make a scattered handful findable from far out. A search that matches
 * much of the tree needs no such help, so past this many matches it is left to the tree's own
 * per-node highlight.
 */
const MATCH_LIMIT = 1200;
/** Up to this many matches glow at full strength; beyond it each one dims so the total stays even. */
const MATCH_FULL = 90;
/** Floats per glow: x, y, radius, kind, r, g, b, phase. */
const STRIDE = 8;
const KIND = { match: 0, route: 1, target: 2 } as const;
const ICE = [0.5, 0.78, 1.0] as const;
const RED = [1.0, 0.34, 0.28] as const;
/** World units of path per radian of the travelling crest. */
const WAVELENGTH = 150;

const still = matchMedia('(prefers-reduced-motion: reduce)');

/**
 * A WebGPU layer over the tree that keeps highlights readable when zoomed out: a soft glow on
 * every search or keyword match, a string of glows along the previewed route with a crest running
 * toward its target, and a halo on the pinned node. The tree itself stays on the WebGL renderer;
 * where WebGPU is missing this layer is simply not created.
 *
 * Drawn with vgpu; strengths are Motion values bound to the shader's uniforms, so a glow that is
 * interrupted mid-animation carries its velocity into the next one.
 */
export class Aura {
  private data = new Float32Array(MAX * STRIDE);
  private count = 0;
  private matches: TreeNode[] = [];
  private route: TreeNode[] = [];
  private targets: TreeNode[] = [];
  private refund = false;
  private routeSig = '';
  private shown = false;
  private dead = false;
  private w = 0;
  private h = 0;

  private field = motionValue(0);
  private routeGlow = motionValue(0);
  private pop = motionValue(1);
  private fade = motionValue(1);

  private constructor(
    private gpu: Gpu,
    private canvas: HTMLCanvasElement,
    private surf: Surface,
    private glow: Draw,
    private buffer: StorageBuffer,
  ) {
    vgpuEffect(glow, { 'view.field': this.field, 'view.route': this.routeGlow, 'view.pop': this.pop, 'view.fade': this.fade });
    void gpu.lost.then(() => this.dispose());
  }

  /** Resolves to null where WebGPU is unavailable or refuses to start. */
  static async create(stage: HTMLCanvasElement): Promise<Aura | null> {
    if (!('gpu' in navigator)) return null;
    let gpu: Gpu | null = null;
    try {
      gpu = await init();
      const canvas = document.createElement('canvas');
      canvas.className = 'aura';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.width = canvas.height = 4;
      canvas.style.display = 'none';
      stage.after(canvas);
      const surf = surface(gpu, canvas, { autoResize: false, alphaMode: 'premultiplied', clearColor: [0, 0, 0, 0] });
      const buffer = storage(gpu, MAX * STRIDE * 4, 'read');
      const glow = draw(gpu, {
        shader,
        vertices: 6,
        instances: 0,
        blend: { color: { src: 'one', dst: 'one' }, alpha: { src: 'one', dst: 'one' } },
      });
      glow.set({
        view: { cam: [0, 0, 1, 1], res: [1, 1], zoom: 1, time: 0, field: 0, route: 0, pop: 1, fade: 1 },
        glows: buffer,
      });
      return new Aura(gpu, canvas, surf, glow, buffer);
    } catch (err) {
      console.warn('[aura] WebGPU layer unavailable', err);
      gpu?.dispose();
      return null;
    }
  }

  /** Nodes lit by a search or a keyword highlight; null clears them. */
  setMatches(nodes: TreeNode[] | null) {
    if (this.dead) return;
    if (nodes?.length && nodes.length <= MATCH_LIMIT) {
      this.matches = nodes;
      this.rebuild();
      this.spring(this.field, Math.min(1, Math.sqrt(MATCH_FULL / nodes.length)), 0.55, 0.2);
    } else if (this.matches.length) {
      const leaving = this.matches;
      this.ease(this.field, 0, 0.32, () => {
        if (this.matches !== leaving) return;
        this.matches = [];
        this.rebuild();
      });
    }
  }

  /**
   * The previewed route, in order from the build outward, and the nodes to mark as targets.
   * `refund` paints the route as a loss.
   */
  setRoute(route: readonly TreeNode[], refund: boolean, targets: readonly TreeNode[]) {
    if (this.dead) return;
    const sig = `${refund ? 'r' : 'p'}:${route.length}:${route[0]?.id ?? ''}:${route[route.length - 1]?.id ?? ''}|${targets.map((t) => t.id).join(',')}`;
    if (sig === this.routeSig) return;
    const hadTargets = this.targets.map((t) => t.id).join(',');
    this.routeSig = sig;
    if (route.length || targets.length) {
      this.route = route.slice(0, 300);
      this.targets = targets.slice(0, 4);
      this.refund = refund;
      this.rebuild();
      // dip, then spring back up: a change of route reads as a pulse rather than a cut.
      // jump() rather than set(), so the dip itself is not read as velocity
      this.routeGlow.jump(Math.min(this.routeGlow.get(), 0.3));
      this.spring(this.routeGlow, 1, 0.5, 0.3);
      if (this.targets.map((t) => t.id).join(',') !== hadTargets) {
        this.pop.jump(0.5);
        this.spring(this.pop, 1, 0.5, 0.5);
      }
    } else {
      const leaving = this.route;
      this.ease(this.routeGlow, 0, 0.24, () => {
        if (this.route !== leaving) return;
        this.route = [];
        this.targets = [];
        this.rebuild();
      });
    }
  }

  /** Fade the whole layer out while something covers the tree. */
  setHidden(hidden: boolean) {
    const to = hidden ? 0 : 1;
    if (this.dead || this.fadeTo === to) return;
    this.fadeTo = to;
    this.ease(this.fade, to, 0.3);
  }
  private fadeTo = 1;

  /** Call once per frame, after the tree has been drawn with the same camera. */
  render(cam: Camera, width: number, height: number, dpr: number, time: number) {
    if (this.dead) return;
    try {
      this.paint(cam, width, height, dpr, time);
    } catch (err) {
      // an optional layer must never take the tree down with it
      console.warn('[aura] stopped', err);
      this.dispose();
    }
  }

  private paint(cam: Camera, width: number, height: number, dpr: number, time: number) {
    const active = this.count > 0 && this.fade.get() > 0.003 && (this.field.get() > 0.003 || this.routeGlow.get() > 0.003);
    if (!active) {
      if (this.shown) {
        this.canvas.style.display = 'none';
        this.shown = false;
      }
      return;
    }
    if (!this.shown) {
      this.canvas.style.display = '';
      this.shown = true;
    }
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (w !== this.w || h !== this.h) {
      this.w = w;
      this.h = h;
      this.surf.resize([w, h]);
    }
    this.glow.set({
      view: {
        cam: [cam.x, cam.y, (2 * cam.zoom) / width, (2 * cam.zoom) / height],
        res: [width, height],
        zoom: cam.zoom,
        time: still.matches ? 0 : time,
      },
    });
    const { surf, glow, count } = this;
    frame(this.gpu, (f) => f.pass(surf, (pass) => pass.draw(glow, { instances: count })));
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.canvas.remove();
    this.gpu.dispose();
  }

  // ------------------------------------------------------------------ internals

  private spring(value: ReturnType<typeof motionValue<number>>, to: number, visualDuration: number, bounce: number) {
    if (still.matches) return void value.jump(to);
    animate(value, to, { type: 'spring', visualDuration, bounce });
  }

  private ease(value: ReturnType<typeof motionValue<number>>, to: number, duration: number, done?: () => void) {
    if (still.matches) {
      value.jump(to);
      done?.();
      return;
    }
    animate(value, to, { duration, ease: 'easeOut', onComplete: done });
  }

  private rebuild() {
    const { data } = this;
    let n = 0;
    const put = (node: TreeNode, kind: number, rgb: readonly [number, number, number], phase: number) => {
      if (n >= MAX) return;
      data.set([node.x, node.y, node.radius, kind, rgb[0], rgb[1], rgb[2], phase], n * STRIDE);
      n++;
    };
    for (const m of this.matches) put(m, KIND.match, ICE, 0);
    const tone = this.refund ? RED : ICE;
    let along = 0;
    let prev: TreeNode | null = null;
    for (const r of this.route) {
      // a refund preview has no direction, so its glows pulse together
      if (prev && !this.refund) along += Math.hypot(r.x - prev.x, r.y - prev.y);
      put(r, KIND.route, tone, along / WAVELENGTH);
      prev = r;
    }
    for (const t of this.targets) put(t, KIND.target, ICE, 0);
    this.count = n;
    if (n) this.buffer.write(data.subarray(0, n * STRIDE));
  }
}
