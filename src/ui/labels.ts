import { cleanStat } from '../data/model';
import type { Ctx } from './context';
import { h } from './dom';

const MAX = 48;

/** Names under notables and keystones once you are close enough to read them. */
export class Labels {
  private layer = h('div', { class: 'labels' });
  private pool: { el: HTMLElement; id: number; text: string; cls: string }[] = [];
  private sig = '';
  private version = 0;
  /** Set true to hide labels (e.g. while an overlay is open). */
  hidden = false;

  constructor(private ctx: Ctx) {
    ctx.root.prepend(this.layer);
    ctx.build.on(() => this.version++);
  }

  update() {
    const { view, build } = this.ctx;
    const cam = view.camera;
    const strength = this.hidden ? 0 : Math.min(1, Math.max(0, (cam.zoom - 0.46) / 0.12));
    const sig = `${cam.x.toFixed(1)}|${cam.y.toFixed(1)}|${cam.zoom.toFixed(4)}|${cam.width}|${cam.height}|${this.version}|${strength > 0}`;
    if (sig === this.sig) return;
    this.sig = sig;
    this.layer.style.opacity = String(strength);
    let used = 0;
    if (strength > 0) {
      for (const n of view.nodesInView(60)) {
        if (n.kind !== 'notable' && n.kind !== 'keystone') continue;
        if (used >= MAX) break;
        let slot = this.pool[used];
        if (!slot) {
          slot = { el: h('div', { class: 'label' }), id: -1, text: '', cls: '' };
          this.layer.append(slot.el);
          this.pool.push(slot);
        }
        const text = cleanStat(build.view(n).name);
        const cls = `label${n.kind === 'keystone' ? ' keystone' : ''}${build.allocated.has(n.id) ? ' on' : ''}`;
        if (slot.text !== text) slot.el.textContent = slot.text = text;
        if (slot.cls !== cls) slot.el.className = slot.cls = cls;
        const p = view.screenOf(n);
        const y = p.y + n.radius * cam.zoom * 1.08 + 5;
        slot.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translateX(-50%)`;
        slot.el.style.display = '';
        used++;
      }
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i].el.style.display = 'none';
  }
}
