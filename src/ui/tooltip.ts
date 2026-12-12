import { cleanStat, type TreeNode } from '../data/model';
import type { HoverInfo } from '../gfx/treeView';
import type { Ctx } from './context';
import { escapeHtml, h } from './dom';
import { markup } from './markup';

export const statHtml = (s: string) => escapeHtml(cleanStat(s)).replace(/[+-]?\d+(?:\.\d+)?%?/g, '<b>$&</b>');

const KIND_COLOUR: Record<string, string> = {
  keystone: '#f2b45a',
  notable: '#e9c46a',
  jewel: '#63d3e6',
  ascendancy: '#c9a2ff',
  normal: '#9fb4d8',
};

export function kindLabel(n: TreeNode, ctx: Ctx): { label: string; colour: string } {
  if (n.ascendancy) {
    const asc = ctx.model.ascendancies.get(n.ascendancy);
    return { label: `${asc?.name ?? 'Ascendancy'}${n.kind === 'notable' ? ' · Notable' : ''}`, colour: asc?.colour ?? KIND_COLOUR.ascendancy };
  }
  if (n.kind === 'keystone') return { label: 'Keystone', colour: KIND_COLOUR.keystone };
  if (n.kind === 'notable') return { label: 'Notable', colour: KIND_COLOUR.notable };
  if (n.kind === 'jewel') return { label: 'Jewel socket', colour: KIND_COLOUR.jewel };
  if (n.kind === 'classStart') return { label: 'Class start', colour: KIND_COLOUR.notable };
  if (n.isAttribute) return { label: 'Attribute', colour: KIND_COLOUR.normal };
  return { label: 'Passive', colour: KIND_COLOUR.normal };
}

/** Node card that tracks the hovered node as the camera moves. */
export class Tooltip {
  private el = h('div', { class: 'tooltip glass', role: 'tooltip' });
  private info: HoverInfo | null = null;
  private w = 316;
  private ht = 0;

  constructor(private ctx: Ctx) {
    ctx.root.append(this.el);
  }

  show(info: HoverInfo | null) {
    this.info = info;
    if (!info) {
      this.el.classList.remove('show');
      return;
    }
    const { build } = this.ctx;
    const n = info.node;
    const v = build.view(n);
    const { label, colour } = kindLabel(n, this.ctx);
    const allocated = build.allocated.has(n.id);
    const isRoot = n.kind === 'classStart' || n.kind === 'ascStart';
    const name = n.kind === 'classStart' ? build.cls?.name ?? v.name : cleanStat(v.name);

    // keywords are marked here but only become links in the pinned card, which a click opens
    const stat = (s: string) => {
      const el = h('div', { class: 'tt-stat' });
      el.append(markup(s, this.ctx.codex, { interactive: false }));
      return el;
    };
    const stats = v.stats.map(stat);
    if (n.variants.length) stats.push(h('div', { class: 'tt-stat tt-more' }, `Grants one of ${n.variants.length} effects, set by a choice elsewhere in this tree`));
    if (n.kind === 'jewel') stats.push(h('div', { class: 'tt-stat' }, 'Holds a jewel that can alter passives around it.'));
    if (isRoot) stats.push(h('div', { class: 'tt-stat' }, n.kind === 'classStart' ? 'Where your path begins.' : 'The root of your ascendancy.'));

    let foot: HTMLElement | null = null;
    const dot = () => h('span', { class: 'dot' });
    if (!build.cls) {
      foot = h('div', { class: 'tt-foot' }, dot(), 'Choose a class to start allocating');
    } else if (isRoot) {
      foot = null;
    } else if (allocated) {
      const extra = info.orphans.length - 1;
      foot = h('div', { class: 'tt-foot refund' }, dot(), extra > 0 ? `Double-click to refund · also frees ${extra} node${extra > 1 ? 's' : ''}` : 'Double-click to refund');
    } else if (info.path) {
      const cost = info.path.filter((id) => !this.ctx.model.nodes.get(id)!.isFree).length;
      foot = h('div', { class: 'tt-foot add' }, dot(), cost <= 1 ? `Double-click to allocate · ${cost} point` : `Double-click to allocate · ${cost} points by the shortest path`);
    } else {
      foot = h('div', { class: 'tt-foot' }, dot(), n.isMultipleChoiceOption ? 'Allocate its parent first' : 'Not reachable from your tree');
    }
    const foot2 = h('div', { class: `tt-foot hint2${foot ? '' : ' solo'}` }, 'Click to pin this card and follow its keywords');

    this.el.style.setProperty('--tt', colour);
    const parts: (HTMLElement | null)[] = [
      h(
        'div',
        { class: 'tt-head' },
        h('div', { class: 'tt-kind' }, h('span', null, label), h('span', { class: `state${allocated ? ' on' : ''}` }, allocated && !isRoot ? 'Allocated' : '')),
        h('div', { class: 'tt-name' }, name || 'Unnamed passive'),
      ),
      stats.length || n.flavour.length
        ? h('div', { class: 'tt-body' }, stats, n.flavour.length ? h('div', { class: 'tt-flavour' }, n.flavour.join('\n')) : null)
        : null,
      foot,
      foot2,
    ];
    this.el.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
    this.w = this.el.offsetWidth;
    this.ht = this.el.offsetHeight;
    this.place();
    this.el.classList.add('show');
  }

  /** Call every frame: keeps the card beside its node. */
  place() {
    const info = this.info;
    if (!info) return;
    const { view } = this.ctx;
    const p = view.screenOf(info.node);
    const r = Math.max(info.node.radius * view.camera.zoom * 1.25, 12) + 14;
    const vw = view.camera.width;
    const vh = view.camera.height;
    let x = p.x + r;
    if (x + this.w > vw - 12) x = p.x - r - this.w;
    if (x < 12) x = Math.min(Math.max(12, p.x - this.w / 2), vw - this.w - 12);
    let y = p.y - Math.min(this.ht * 0.3, 60);
    y = Math.min(Math.max(72, y), vh - this.ht - 12);
    this.el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }
}
