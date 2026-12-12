import { animate, motionValue, springValue, type MotionValue } from 'motion';
import * as THREE from 'three';
import {
  draw,
  effect,
  frame,
  init,
  pingPong,
  sampler,
  storage,
  surface,
  target,
  uniforms,
  type Draw,
  type Effect,
  type Gpu,
  type PingPongTargets,
  type SharedUniforms,
  type StorageBuffer,
  type Surface,
  type Target,
} from 'vgpu';
import type { ClassTheme } from '../theme';
import advectShader from './aether/advect.wgsl';
import divergenceShader from './aether/divergence.wgsl';
import fieldShader from './aether/field.wgsl';
import motesShader from './aether/motes.wgsl';
import presentShader from './aether/present.wgsl';
import pressureShader from './aether/pressure.wgsl';
import projectShader from './aether/project.wgsl';
import type { Camera } from './camera';

/** Motes of dust drawn each frame. */
const MOTES = 960;
/** Places a burst of light can be running at once; a ninth replaces the oldest. */
const BURSTS = 8;
/** Rounds of the pressure solver per frame. */
const ROUNDS = 10;
/** CSS pixels covered by one cell of the flow. */
const CELL = 4;
/** The deepest sheet of dust (see motes.wgsl); the dust tile is sized so this one still covers the view. */
const DEEPEST = 0.34;

type Value = MotionValue<number>;
type Vec4 = [number, number, number, number];

const blankFrame = () => ({
  cam: [0, 0, 1, 0] as Vec4,
  prev: [0, 0, 1, 0] as Vec4,
  res: [1, 1, 0, 0] as Vec4,
  pointer: [0, 0, 0, 0] as Vec4,
  lantern: [0, 0, 0, 0] as Vec4,
  tintA: [0.1, 0.16, 0.4, 0] as Vec4,
  tintB: [0.3, 0.1, 0.3, 0] as Vec4,
  accent: [0.91, 0.77, 0.42, 0] as Vec4,
  drift: [0, 0, 2000, 0] as Vec4,
  rush: [0, 0, 0, 0] as Vec4,
});

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The living background: mist, bright currents and drifting dust behind the tree, drawn with
 * WebGPU. Under it runs a small fluid simulation, so the pointer leaves eddies in the mist and
 * spending points pours light into it that curls away.
 *
 * It draws into a canvas that is never shown. The tree's WebGL background samples that canvas as a
 * texture, so everything here still sits behind the nodes and passes through the same bloom,
 * vignette and grain. Where WebGPU is missing, or the hand-over between the two fails, this layer
 * is simply absent and the WebGL background paints its own simpler mist.
 *
 * Drawn with vgpu. Everything that eases — the class colours, how alive the mist is, the light
 * that trails the pointer, the streaking of dust as the camera moves — is a Motion value, so a
 * change that interrupts another carries on from wherever that one had got to.
 */
export class Aether {
  /** The finished picture, for the WebGL background to sample. */
  readonly texture: THREE.CanvasTexture<OffscreenCanvas>;

  private dead = false;
  private checked = false;
  private w = 0;
  private h = 0;
  private sw = 0;
  private sh = 0;
  private last: { x: number; y: number; zoom: number } | null = null;
  private pointer: { x: number; y: number } | null = null;
  private pointerWas: { x: number; y: number } | null = null;
  private pull = { x: 0, y: 0 };
  private phase = 0;
  private drifted = { x: 0, y: 0 };
  private burstData = new Float32Array(BURSTS * 4);
  private slot = 0;

  /** How much of the WebGL background this layer has taken over. */
  private shown = motionValue(0);
  private energy = motionValue(0);
  private surge = motionValue(0);
  private lamp = motionValue(0);
  private lampOn = false;
  /** tintA rgb, tintB rgb, accent rgb */
  private tone: Value[] = [0.1, 0.16, 0.4, 0.3, 0.1, 0.3, 0.91, 0.77, 0.42].map((v) => motionValue(v));
  private wind: [Value, Value] = [motionValue(4), motionValue(-5)];
  private at: [Value, Value] = [motionValue(0), motionValue(0)];
  private lampAt: [Value, Value];
  private speed: [Value, Value, Value] = [motionValue(0), motionValue(0), motionValue(0)];
  private rush: [Value, Value, Value];

  private constructor(
    private renderer: THREE.WebGLRenderer,
    private gpu: Gpu,
    private canvas: OffscreenCanvas,
    private surf: Surface,
    private scene: Target,
    private state: PingPongTargets,
    private pressure: PingPongTargets,
    private view: SharedUniforms<ReturnType<typeof blankFrame>>,
    private bursts: StorageBuffer,
    private pass: { advect: Effect; diverge: Effect; relax: Effect; project: Effect; field: Effect; motes: Draw; present: Effect },
  ) {
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.flipY = false;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.colorSpace = THREE.NoColorSpace;
    // the light drifts after the pointer rather than tracking it, and the streaks ease in and out of a camera move
    this.lampAt = [springValue(this.at[0], { stiffness: 26, damping: 12 }), springValue(this.at[1], { stiffness: 26, damping: 12 })];
    this.rush = [
      springValue(this.speed[0], { stiffness: 260, damping: 30 }),
      springValue(this.speed[1], { stiffness: 260, damping: 30 }),
      springValue(this.speed[2], { stiffness: 260, damping: 30 }),
    ];
    void gpu.lost.then(() => this.dispose());
  }

  /** Resolves to null where WebGPU is unavailable or refuses to start. */
  static async create(renderer: THREE.WebGLRenderer): Promise<Aether | null> {
    if (!('gpu' in navigator) || typeof OffscreenCanvas === 'undefined') return null;
    let gpu: Gpu | null = null;
    try {
      gpu = await init();
      const canvas = new OffscreenCanvas(8, 8);
      const surf = surface(gpu, canvas, { autoResize: false, alphaMode: 'opaque', clearColor: [0, 0, 0, 1] });
      const scene = target(gpu, { size: [8, 8], format: 'rgba16float' });
      const state = pingPong(gpu, 8, 8, { format: 'rgba16float' });
      const pressure = pingPong(gpu, 8, 8, { format: 'rgba16float' });
      const samp = sampler(gpu, { minFilter: 'linear', magFilter: 'linear' });
      const view = uniforms(gpu, blankFrame());
      const bursts = storage(gpu, BURSTS * 16, 'read');
      bursts.write(new Float32Array(BURSTS * 4));

      const pass = {
        advect: effect(gpu, advectShader, { label: 'aether.advect', set: { view, prevState: state.read, samp, bursts } }),
        diverge: effect(gpu, divergenceShader, { label: 'aether.diverge', set: { view, state: state.read, prevPressure: pressure.read, samp } }),
        relax: effect(gpu, pressureShader, { label: 'aether.relax', set: { pressure: pressure.read, samp } }),
        project: effect(gpu, projectShader, { label: 'aether.project', set: { state: state.read, pressure: pressure.read, samp } }),
        field: effect(gpu, fieldShader, { label: 'aether.field', set: { view, state: state.read, samp, bursts } }),
        motes: draw(gpu, {
          label: 'aether.motes',
          shader: motesShader,
          vertices: 6,
          instances: MOTES,
          blend: { color: { src: 'one', dst: 'one' }, alpha: { src: 'one', dst: 'one' } },
          set: { view, state: state.read, samp },
        }),
        present: effect(gpu, presentShader, { label: 'aether.present', set: { scene, samp } }),
      };
      // build every pipeline now, off the main thread, so the first frame does not stall on it
      await Promise.all([
        pass.advect.compile(state.write),
        pass.diverge.compile(pressure.write),
        pass.relax.compile(pressure.write),
        pass.project.compile(state.write),
        pass.field.compile(scene),
        pass.motes.compile(scene),
        pass.present.compile(surf),
      ]);
      return new Aether(renderer, gpu, canvas, surf, scene, state, pressure, view, bursts, pass);
    } catch (err) {
      console.warn('[aether] WebGPU background unavailable', err);
      gpu?.dispose();
      return null;
    }
  }

  /** Wash the mist in a class's colours and set its dust drifting that class's way. */
  setTheme(theme: ClassTheme, seconds: number) {
    if (this.dead) return;
    const accent = new THREE.Color(theme.accent);
    const to = [...theme.tintA, ...theme.tintB, accent.r, accent.g, accent.b];
    to.forEach((v, i) => this.glide(this.tone[i], v, seconds));
    this.glide(this.wind[0], theme.drift[0], seconds * 2);
    this.glide(this.wind[1], theme.drift[1], seconds * 2);
  }

  /** The more points are spent, the brighter and quicker the mist. */
  setPoints(points: number, animateIt: boolean) {
    if (this.dead) return;
    const to = 1 - Math.exp(-points / 45);
    if (animateIt) animate(this.energy, to, { type: 'spring', visualDuration: 3.2, bounce: 0 });
    else this.energy.jump(to);
  }

  /**
   * Light poured into the flow at a point on the tree, from time `at` on.
   * `strength` runs from about 0.5 for a small node to 1.5 for a keystone; negative marks a refund.
   */
  burst(x: number, y: number, strength: number, at: number) {
    if (this.dead) return;
    this.burstData.set([x, y, at, strength], this.slot * 4);
    this.slot = (this.slot + 1) % BURSTS;
    this.bursts.write(this.burstData);
    if (strength > 0) {
      this.surge.jump(Math.min(0.6, this.surge.get() + 0.15 * strength));
      animate(this.surge, 0, { type: 'spring', visualDuration: 3.6, bounce: 0 });
    }
  }

  /** Where the pointer is over the tree, in CSS pixels; null while it is away or dragging the view. */
  setPointer(p: { x: number; y: number } | null) {
    this.pointer = p;
  }

  /**
   * Call once per frame, before the tree is drawn with the same camera.
   * @returns how far (0 to 1) the WebGL background should give way to this layer's picture.
   */
  render(cam: Camera, width: number, height: number, dpr: number, time: number, dt: number): number {
    if (this.dead) return 0;
    try {
      this.paint(cam, width, height, dpr, time, dt);
    } catch (err) {
      // an optional layer must never take the tree down with it
      console.warn('[aether] stopped', err);
      this.dispose();
      return 0;
    }
    return this.shown.get();
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.shown.jump(0);
    this.texture.dispose();
    this.gpu.dispose();
  }

  // ------------------------------------------------------------------ internals

  private glide(value: Value, to: number, seconds: number) {
    if (seconds <= 0) value.jump(to);
    // no bounce: a colour that overshoots goes somewhere it was never meant to be
    else animate(value, to, { type: 'spring', visualDuration: seconds, bounce: 0 });
  }

  private paint(cam: Camera, width: number, height: number, dpr: number, time: number, dt: number) {
    if (width < 2 || height < 2) return;
    this.fit(width, height, dpr);
    const step = clamp(dt, 1 / 240, 0.1);
    const energy = clamp(this.energy.get(), 0, 1.5);
    const surge = Math.max(0, this.surge.get());

    // the camera: where it was, and how fast it is going
    const was = this.last ?? { x: cam.x, y: cam.y, zoom: cam.zoom };
    this.last = { x: cam.x, y: cam.y, zoom: cam.zoom };
    const top = 9000 / cam.zoom;
    this.speed[0].set(clamp((cam.x - was.x) / step, -top, top));
    this.speed[1].set(clamp((cam.y - was.y) / step, -top, top));
    this.speed[2].set(clamp(Math.log(cam.zoom / was.zoom) / step, -6, 6));

    // the pointer: where it is, and how hard it is pushing
    const p = this.pointer;
    if (p) {
      const x = p.x - width / 2;
      const y = p.y - height / 2;
      const prev = this.pointerWas;
      const vx = prev ? clamp((x - prev.x) / step, -1500, 1500) : 0;
      const vy = prev ? clamp((y - prev.y) / step, -1500, 1500) : 0;
      this.pull = { x: (this.pull.x + vx) / 2, y: (this.pull.y + vy) / 2 };
      this.pointerWas = { x, y };
      this.at[0].set(x);
      this.at[1].set(y);
      if (!this.lampOn) {
        // light it where the pointer is, not wherever it was last seen
        this.lampAt[0].jump(x);
        this.lampAt[1].jump(y);
      }
    } else {
      this.pull = { x: 0, y: 0 };
      this.pointerWas = null;
    }
    if (!!p !== this.lampOn) {
      this.lampOn = !!p;
      animate(this.lamp, p ? 1 : 0, { duration: p ? 1.8 : 2.6, ease: 'easeInOut' });
    }

    // slow enough that the mist has to be watched for a few seconds before it is seen to move
    this.phase += step * (0.003 + 0.0015 * energy + 0.003 * surge);
    this.drifted.x += step * this.wind[0].get();
    this.drifted.y += step * this.wind[1].get();
    const tile = (1.12 * Math.max(width, height)) / Math.pow(cam.minZoom * 0.9 * 12, DEEPEST);
    const tone = this.tone.map((v) => Math.max(0, v.get()));

    this.view.set({
      cam: [cam.x, cam.y, cam.zoom, time],
      prev: [was.x, was.y, was.zoom, step],
      res: [width, height, this.phase, 0],
      pointer: [this.pointerWas?.x ?? 0, this.pointerWas?.y ?? 0, this.pull.x, this.pull.y],
      lantern: [this.lampAt[0].get(), this.lampAt[1].get(), this.lamp.get(), 0],
      tintA: [tone[0], tone[1], tone[2], energy],
      tintB: [tone[3], tone[4], tone[5], surge],
      accent: [tone[6], tone[7], tone[8], 0],
      drift: [this.drifted.x, this.drifted.y, tile, 0],
      rush: [this.rush[0].get(), this.rush[1].get(), this.rush[2].get(), 0],
    });

    const { state, pressure, pass, scene, surf } = this;
    frame(this.gpu, (f) => {
      pass.advect.set({ prevState: state.read });
      f.pass(state.write, pass.advect);
      state.swap();

      pass.diverge.set({ state: state.read, prevPressure: pressure.read });
      f.pass(pressure.write, pass.diverge);
      pressure.swap();
      for (let i = 0; i < ROUNDS; i++) {
        pass.relax.set({ pressure: pressure.read });
        f.pass(pressure.write, pass.relax);
        pressure.swap();
      }
      pass.project.set({ state: state.read, pressure: pressure.read });
      f.pass(state.write, pass.project);
      state.swap();

      pass.field.set({ state: state.read });
      pass.motes.set({ state: state.read });
      f.pass(scene, (p2) => {
        p2.draw(pass.field);
        p2.draw(pass.motes, { instances: MOTES });
      });
      f.pass(surf, pass.present);
    });
    this.texture.needsUpdate = true;

    if (!this.checked) {
      this.checked = true;
      if (!this.arrives()) throw new Error('the WebGL renderer cannot read the WebGPU canvas');
      animate(this.shown, 1, { duration: 1.8, ease: 'easeInOut' });
    }
  }

  private fit(width: number, height: number, dpr: number) {
    // the picture is soft, so it is drawn below the screen's own resolution and scaled up
    const scale = clamp(dpr * 0.5, 0.75, 1);
    const w = Math.max(8, Math.round(width * scale));
    const h = Math.max(8, Math.round(height * scale));
    if (w !== this.w || h !== this.h) {
      this.w = w;
      this.h = h;
      this.surf.resize([w, h]);
      this.scene.resize([w, h]);
      // the WebGL copy was allocated at the old size
      this.texture.dispose();
    }
    const sw = Math.max(8, Math.ceil(width / CELL));
    const sh = Math.max(8, Math.ceil(height / CELL));
    if (sw !== this.sw || sh !== this.sh) {
      this.sw = sw;
      this.sh = sh;
      for (const t of [this.state.read, this.state.write, this.pressure.read, this.pressure.write]) t.resize([sw, sh]);
    }
  }

  /**
   * Checks, once, that a picture drawn with WebGPU really reaches WebGL: copies the canvas into a
   * scratch texture and reads one pixel back. The picture is never pure black, so black means the
   * browser handed over nothing.
   */
  private arrives(): boolean {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const px = new Uint8Array(4);
    const tex = gl.createTexture();
    const fb = gl.createFramebuffer();
    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.canvas);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        gl.readPixels(this.w >> 1, this.h >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fb);
      gl.deleteTexture(tex);
      this.renderer.resetState();
    }
    return px[0] + px[1] + px[2] > 0;
  }
}
