import gsap from 'gsap';
import { shared } from './shared';

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * 2D camera: zoom is CSS pixels per world unit. Wheel zoom eases toward a target while keeping
 * the point under the cursor fixed; drags carry inertia; flyTo arcs out and back in.
 */
export class Camera {
  x = 0;
  y = 0;
  zoom = 0.05;
  width = 1;
  height = 1;
  minZoom = 0.01;
  maxZoom = 1.35;

  private zoomTarget = 0.05;
  private anchor = { sx: 0, sy: 0, wx: 0, wy: 0, active: false };
  private vx = 0;
  private vy = 0;
  private dragging = false;
  private samples: { t: number; x: number; y: number }[] = [];
  private flight: gsap.core.Tween | null = null;
  /** Pixels reserved by UI panels so "centre" means the centre of the visible tree. */
  inset = { left: 0, right: 0, top: 0, bottom: 0 };

  constructor(private bounds: Bounds) {}

  resize(w: number, h: number) {
    this.width = w;
    this.height = h;
    this.minZoom = this.fitZoom() * 0.72;
  }

  fitZoom(): number {
    const b = this.bounds;
    const w = this.width - this.inset.left - this.inset.right;
    const h = this.height - this.inset.top - this.inset.bottom;
    return Math.min(w / (b.maxX - b.minX + 1800), h / (b.maxY - b.minY + 1800));
  }

  screenToWorld(sx: number, sy: number) {
    return { x: this.x + (sx - this.width / 2) / this.zoom, y: this.y + (sy - this.height / 2) / this.zoom };
  }

  worldToScreen(wx: number, wy: number) {
    return { x: (wx - this.x) * this.zoom + this.width / 2, y: (wy - this.y) * this.zoom + this.height / 2 };
  }

  get isMoving() {
    return this.dragging || !!this.flight || Math.abs(this.zoomTarget - this.zoom) > this.zoom * 0.002 || Math.hypot(this.vx, this.vy) > 4;
  }

  // ---------- input ----------

  wheel(sx: number, sy: number, delta: number) {
    this.cancelFlight();
    this.zoomTarget = clamp(this.zoomTarget * Math.exp(-delta), this.minZoom, this.maxZoom);
    const w = this.screenToWorld(sx, sy);
    this.anchor = { sx, sy, wx: w.x, wy: w.y, active: true };
    this.vx = this.vy = 0;
  }

  zoomBy(factor: number) {
    this.wheel(this.width / 2, this.height / 2, -Math.log(factor));
  }

  dragStart(sx: number, sy: number) {
    this.cancelFlight();
    this.dragging = true;
    this.anchor.active = false;
    this.zoomTarget = this.zoom;
    this.vx = this.vy = 0;
    this.samples = [{ t: performance.now(), x: sx, y: sy }];
  }

  dragMove(sx: number, sy: number) {
    if (!this.dragging) return;
    const last = this.samples[this.samples.length - 1];
    this.x -= (sx - last.x) / this.zoom;
    this.y -= (sy - last.y) / this.zoom;
    const t = performance.now();
    this.samples.push({ t, x: sx, y: sy });
    while (this.samples.length > 2 && t - this.samples[0].t > 90) this.samples.shift();
  }

  dragEnd() {
    if (!this.dragging) return;
    this.dragging = false;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const dt = (last.t - first.t) / 1000;
    if (dt > 0.012 && performance.now() - last.t < 60) {
      this.vx = -(last.x - first.x) / dt / this.zoom;
      this.vy = -(last.y - first.y) / dt / this.zoom;
    }
  }

  /** Two-finger pinch: scale about the midpoint and pan with it. */
  pinch(sx: number, sy: number, scale: number, dx: number, dy: number) {
    this.cancelFlight();
    const w = this.screenToWorld(sx, sy);
    this.zoom = this.zoomTarget = clamp(this.zoom * scale, this.minZoom, this.maxZoom);
    this.x = w.x - (sx + dx - this.width / 2) / this.zoom;
    this.y = w.y - (sy + dy - this.height / 2) / this.zoom;
    this.anchor.active = false;
  }

  // ---------- motion ----------

  cancelFlight() {
    this.flight?.kill();
    this.flight = null;
  }

  jumpTo(x: number, y: number, zoom: number) {
    this.cancelFlight();
    this.x = x;
    this.y = y;
    this.zoom = this.zoomTarget = clamp(zoom, this.minZoom, this.maxZoom);
    this.vx = this.vy = 0;
    this.anchor.active = false;
  }

  /** Centre of the unobstructed viewport, as an offset from the true centre in pixels. */
  private insetOffset() {
    return { x: (this.inset.left - this.inset.right) / 2, y: (this.inset.top - this.inset.bottom) / 2 };
  }

  flyTo(x: number, y: number, zoom: number, duration = 1.25, ease = 'power3.inOut') {
    this.cancelFlight();
    this.anchor.active = false;
    this.vx = this.vy = 0;
    const z1 = clamp(zoom, this.minZoom, this.maxZoom);
    const off = this.insetOffset();
    const tx = x - off.x / z1;
    const ty = y - off.y / z1;
    const x0 = this.x, y0 = this.y, z0 = this.zoom;
    // Long hops pull back first so the journey reads as travel rather than a smear.
    const travelPx = Math.hypot(tx - x0, ty - y0) * Math.min(z0, z1);
    const lift = clamp(travelPx / Math.max(this.width, this.height) - 0.35, 0, 1.4) * 0.55;
    const s = { u: 0 };
    this.flight = gsap.to(s, {
      u: 1,
      duration,
      ease,
      onUpdate: () => {
        const u = s.u;
        const lz = Math.log(z0) + (Math.log(z1) - Math.log(z0)) * u - lift * Math.sin(Math.PI * u);
        this.zoom = this.zoomTarget = clamp(Math.exp(lz), this.minZoom * 0.9, this.maxZoom);
        this.x = x0 + (tx - x0) * u;
        this.y = y0 + (ty - y0) * u;
      },
      onComplete: () => {
        this.flight = null;
      },
    });
  }

  fit(duration = 1.2) {
    const b = this.bounds;
    this.flyTo((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, this.fitZoom(), duration);
  }

  update(dt: number) {
    if (!this.flight) {
      if (Math.abs(this.zoomTarget - this.zoom) > 1e-7) {
        const k = 1 - Math.exp(-dt * 13);
        this.zoom = Math.exp(Math.log(this.zoom) + (Math.log(this.zoomTarget) - Math.log(this.zoom)) * k);
        if (Math.abs(this.zoomTarget - this.zoom) < this.zoom * 0.0005) this.zoom = this.zoomTarget;
        if (this.anchor.active) {
          this.x = this.anchor.wx - (this.anchor.sx - this.width / 2) / this.zoom;
          this.y = this.anchor.wy - (this.anchor.sy - this.height / 2) / this.zoom;
        }
      }
      if (!this.dragging && (this.vx || this.vy)) {
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        const f = Math.exp(-dt * 4.6);
        this.vx *= f;
        this.vy *= f;
        if (Math.hypot(this.vx, this.vy) * this.zoom < 3) this.vx = this.vy = 0;
      }
      // keep the tree from being lost off-screen
      const b = this.bounds;
      const mx = (b.maxX - b.minX) * 0.08;
      this.x = clamp(this.x, b.minX - mx, b.maxX + mx);
      this.y = clamp(this.y, b.minY - mx, b.maxY + mx);
    }

    shared.uView.value.set(this.x, this.y, (2 * this.zoom) / this.width, (2 * this.zoom) / this.height);
    shared.uZoom.value = this.zoom;
    shared.uRes.value.set(this.width, this.height);
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
