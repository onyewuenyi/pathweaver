import { cleanStat } from '../data/model';
import { aggregateStats, attributeTotals } from '../state/stats';
import type { Ctx } from './context';
import { h, svg } from './dom';
import { ICONS } from './icons';
import { skillIcon } from './sprites';
import { kindLabel, statHtml } from './tooltip';

const CATEGORY_ORDER = ['Attributes', 'Life & Mana', 'Defence', 'Damage', 'Critical', 'Elemental', 'Chaos & Physical', 'Speed', 'Minions', 'Other'];

/** Right-hand drawer: attributes, every stat the build grants, and its notable picks. */
export class Summary {
  readonly el: HTMLElement;
  isOpen = false;
  onToggle: (open: boolean) => void = () => {};
  private tab: 'stats' | 'nodes' = 'stats';
  private head = h('div', { class: 'sum-head' });
  private attrs = h('div', { class: 'attrs' });
  private tabs = h('div', { class: 'tabs' });
  private body = h('div', { class: 'sum-body' });
  private dirty = true;

  constructor(private ctx: Ctx) {
    this.el = h('aside', { class: 'summary glass', 'aria-label': 'Build summary' }, this.head, this.attrs, this.tabs, this.body);
    ctx.root.append(this.el);
    ctx.build.on(() => {
      this.dirty = true;
      if (this.isOpen) this.render();
    });
  }

  toggle(open = !this.isOpen) {
    this.isOpen = open;
    this.el.classList.toggle('open', open);
    this.ctx.root.classList.toggle('summary-open', open);
    if (open && this.dirty) this.render();
    this.onToggle(open);
  }

  private render() {
    this.dirty = false;
    const { build, model, view } = this.ctx;
    const c = build.cls;
    this.head.replaceChildren(h('div', { class: 'sum-title' }, c?.name ?? 'No class'), h('div', { class: 'sum-sub' }, build.asc?.name ?? (c ? 'No ascendancy chosen' : 'Choose a class to begin')));

    const t = attributeTotals(build);
    this.attrs.replaceChildren(
      ...([
        ['Strength', t.str, 'str'],
        ['Dexterity', t.dex, 'dex'],
        ['Intelligence', t.int, 'int'],
      ] as const).map(([label, value, key]) => h('div', { class: 'attr', '--c': `var(--${key})` }, h('span', null, label.slice(0, 3)), h('b', null, value))),
    );

    const lines = aggregateStats(build);
    const picks = [...build.allocated]
      .map((id) => model.nodes.get(id)!)
      .filter((n) => n.kind === 'keystone' || n.kind === 'notable' || n.kind === 'jewel')
      .sort((a, b) => (a.kind === 'keystone' ? 0 : a.kind === 'notable' ? 1 : 2) - (b.kind === 'keystone' ? 0 : b.kind === 'notable' ? 1 : 2) || a.name.localeCompare(b.name));

    const tabBtn = (id: 'stats' | 'nodes', label: string, n: number) =>
      h(
        'button',
        {
          class: `tab${this.tab === id ? ' on' : ''}`,
          onclick: () => {
            this.tab = id;
            this.render();
          },
        },
        label,
        h('small', null, n),
      );
    this.tabs.replaceChildren(tabBtn('stats', 'Stats', lines.length), tabBtn('nodes', 'Notables', picks.length));

    const empty = (text: string) => {
      const el = h('div', { class: 'sum-empty' });
      el.append(svg(ICONS.spark), h('div', null, text));
      return el;
    };

    if (this.tab === 'stats') {
      if (!lines.length) return this.body.replaceChildren(empty('Allocate passives and everything they grant is totalled here.'));
      const groups = new Map<string, typeof lines>();
      for (const l of lines) {
        if (!groups.has(l.category)) groups.set(l.category, []);
        groups.get(l.category)!.push(l);
      }
      this.body.replaceChildren(
        ...CATEGORY_ORDER.filter((cat) => groups.has(cat)).map((cat) =>
          h('section', { class: 'stat-group' }, h('h4', null, cat), groups.get(cat)!.map((l) => h('div', { class: 'stat-line', html: statHtml(l.text) }))),
        ),
      );
    } else {
      if (!picks.length) return this.body.replaceChildren(empty('Keystones, notables and jewel sockets you take are listed here.'));
      this.body.replaceChildren(
        ...picks.map((n) => {
          const v = build.view(n);
          return h(
            'button',
            {
              class: `node-row ${n.kind}`,
              onclick: () => {
                view.flyToNode(n, Math.max(view.camera.zoom, 0.52));
                this.ctx.inspect({ type: 'node', node: n });
              },
            },
            skillIcon(v.icon, n.kind, 30),
            h('div', null, h('b', null, cleanStat(v.name)), h('span', null, kindLabel(n, this.ctx).label)),
          );
        }),
      );
    }
  }
}
