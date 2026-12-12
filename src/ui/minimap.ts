import type { Ctx } from './context';
import { h } from './dom';

const SIZE = 168;

/** Circular overview: every node as a speck, the build in gold, and the current viewport. */
export class Minimap {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private base: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private scale: number;
  private cx: number;
  private cy: number;
  private px: number;
  private last = '';
  private buildDirty = true;

  constructor(private ctx: Ctx) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.px = SIZE * dpr;
    this.canvas = h('canvas', { width: this.px, height: this.px });
    this.base = h('canvas', { width: this.px, height: this.px });
    this.g = this.canvas.getContext('2d')!;
    this.el = h('div', { class: 'minimap glass', title: 'Overview — click or drag to travel' }, this.canvas);
    ctx.root.append(this.el);

    const b = ctx.model.bounds;
    this.cx = (b.minX + b.maxX) / 2;
    this.cy = (b.minY + b.maxY) / 2;
    this.scale = (this.px * 0.94) / Math.max(b.maxX - b.minX, b.maxY - b.minY);
    this.drawBase();

    let dragging = false;
    const travel = (e: PointerEvent, fly: boolean) => {
      const r = this.canvas.getBoundingClientRect();
      const wx = this.cx + ((e.clientX - r.left) / r.width - 0.5) * (this.px / this.scale);
      const wy = this.cy + ((e.clientY - r.top) / r.height - 0.5) * (this.px / this.scale);
      const cam = ctx.view.camera;
      if (fly) cam.flyTo(wx, wy, Math.max(cam.zoom, cam.fitZoom() * 3.2), 0.9);
      else cam.jumpTo(wx, wy, cam.zoom);
    };
    this.el.addEventListener('pointerdown', (e) => {
      dragging = true;
      this.el.setPointerCapture(e.pointerId);
      travel(e, true);
    });
    this.el.addEventListener('pointermove', (e) => {
      if (dragging && (e.movementX || e.movementY)) travel(e, false);
    });
    this.el.addEventListener('pointerup', () => (dragging = false));
    ctx.build.on((e) => e.type !== 'loadout' && (this.buildDirty = true));
  }

  private toMap(x: number, y: number): [number, number] {
    return [(x - this.cx) * this.scale + this.px / 2, (y - this.cy) * this.scale + this.px / 2];
  }

  private drawBase() {
    const g = this.base.getContext('2d')!;
    const k = this.px / SIZE;
    for (const n of this.ctx.model.nodeList) {
      if (n.ascendancy || n.kind === 'mastery' || n.kind === 'classStart') continue;
      const [x, y] = this.toMap(n.x, n.y);
      const big = n.kind === 'keystone' ? 1.5 : n.kind === 'notable' || n.kind === 'jewel' ? 1.0 : 0.55;
      g.fillStyle = n.kind === 'keystone' ? 'rgba(255,214,140,.95)' : n.kind === 'notable' ? 'rgba(214,186,128,.7)' : n.kind === 'jewel' ? 'rgba(110,210,230,.8)' : 'rgba(150,162,210,.42)';
      g.beginPath();
      g.arc(x, y, big * k, 0, Math.PI * 2);
      g.fill();
    }
  }

  /** Redraws only when the camera or the build changed. */
  update() {
    const { view, build, model } = this.ctx;
    const cam = view.camera;
    const sig = `${cam.x.toFixed(0)}|${cam.y.toFixed(0)}|${cam.zoom.toFixed(4)}|${cam.width}|${cam.height}|${view.matchesRev}|${view.pinned?.id ?? ''}`;
    if (sig === this.last && !this.buildDirty) return;
    this.last = sig;
    this.buildDirty = false;
    const g = this.g;
    const k = this.px / SIZE;
    g.clearRect(0, 0, this.px, this.px);
    // with a search on, the map answers "where are the rest of them?": matches lit, the rest faded
    const found = view.matches && view.matches.size <= 1500 ? view.matches : null;
    g.globalAlpha = found ? 0.3 : 1;
    g.drawImage(this.base, 0, 0);
    g.globalAlpha = 1;
    if (found) {
      g.save();
      g.shadowColor = 'rgba(120,220,255,.9)';
      g.shadowBlur = 4 * k;
      g.fillStyle = '#bfefff';
      for (const id of found) {
        const n = model.nodes.get(id);
        if (!n || n.ascendancy) continue;
        const [x, y] = this.toMap(n.x, n.y);
        g.beginPath();
        g.arc(x, y, (n.kind === 'normal' ? 1.2 : 1.9) * k, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }

    g.save();
    g.shadowColor = 'rgba(255,200,100,.9)';
    g.shadowBlur = 5 * k;
    g.fillStyle = '#ffd98a';
    for (const id of build.allocated) {
      const n = model.nodes.get(id)!;
      if (n.ascendancy) continue;
      const [x, y] = this.toMap(n.x, n.y);
      g.beginPath();
      g.arc(x, y, (n.kind === 'normal' ? 1.1 : 1.8) * k, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();

    // the pinned node, so its card can always be traced back to a place on the tree
    const pin = view.pinned;
    if (pin && !pin.ascendancy) {
      const [x, y] = this.toMap(pin.x, pin.y);
      g.strokeStyle = '#fff';
      g.lineWidth = 1.3 * k;
      g.beginPath();
      g.arc(x, y, 3.6 * k, 0, Math.PI * 2);
      g.stroke();
    }

    const [x0, y0] = this.toMap(cam.x - cam.width / 2 / cam.zoom, cam.y - cam.height / 2 / cam.zoom);
    const [x1, y1] = this.toMap(cam.x + cam.width / 2 / cam.zoom, cam.y + cam.height / 2 / cam.zoom);
    if (x1 - x0 < this.px * 0.98 || y1 - y0 < this.px * 0.98) {
      g.fillStyle = 'rgba(255,255,255,.06)';
      g.strokeStyle = 'rgba(255,255,255,.75)';
      g.lineWidth = 1.2 * k;
      g.beginPath();
      g.roundRect(x0, y0, x1 - x0, y1 - y0, 3 * k);
      g.fill();
      g.stroke();
    }
  }
}
