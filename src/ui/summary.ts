import { cleanStat, type TreeNode } from '../data/model';
import { aggregateStats, attributeTotals, type StatLine } from '../state/stats';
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
  /** Hand the tree's highlight back to whoever had it (the search box). */
  onClearHighlight: () => void = () => {};
  private tab: 'stats' | 'nodes' = 'stats';
  private head = h('div', { class: 'sum-head' });
  private attrs = h('div', { class: 'attrs' });
  private tabs = h('div', { class: 'tabs' });
  private body = h('div', { class: 'sum-body' });
  private dirty = true;

  constructor(private ctx: Ctx) {
    this.el = h('aside', { class: 'summary glass', 'aria-label': 'Build summary' }, this.head, this.attrs, this.tabs, this.body);
    ctx.root.append(this.el);
    // resting on a row shows where that node is, and the route to it if it is not yet taken
    this.body.addEventListener('pointerover', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-node]');
      this.point(el && e.pointerType !== 'touch' ? ctx.model.nodes.get(Number(el.dataset.node)) ?? null : null);
    });
    this.body.addEventListener('pointerleave', () => this.point(null));
    ctx.build.on((e) => {
      if (e.type === 'loadout') return;
      this.dirty = true;
      if (this.isOpen) this.render();
    });
  }

  /** On a phone the drawer covers the tree, so anything that points at the tree must get out of its way. */
  private get covers() {
    return this.ctx.view.camera.width <= 640;
  }

  toggle(open = !this.isOpen, keepHighlight = false) {
    // closing the drawer takes its highlight off the tree with it
    if (!open && !keepHighlight && this.ctx.view.searchOwner.startsWith('summary:')) this.onClearHighlight();
    this.isOpen = open;
    this.el.classList.toggle('open', open);
    this.ctx.root.classList.toggle('summary-open', open);
    if (open && this.dirty) this.render();
    this.onToggle(open);
  }

  private pointed: TreeNode | null = null;

  private point(n: TreeNode | null) {
    if (n === this.pointed) return;
    this.pointed = n;
    this.ctx.view.showNode(n);
  }

  /** A total that, when pressed, lights up the nodes it was added up from. */
  private statLine(l: StatLine): HTMLElement {
    const { view, model } = this.ctx;
    const owner = `summary:${l.template.toLowerCase()}`;
    const on = view.searchOwner === owner;
    const n = l.sources.length;
    return h(
      'button',
      {
        class: `stat-line${on ? ' on' : ''}`,
        'aria-pressed': String(on),
        title: on ? 'Clear the highlight' : `Show the ${n === 1 ? 'node' : `${n} nodes`} this comes from`,
        onclick: () => {
          if (view.searchOwner === owner) this.onClearHighlight();
          else {
            view.setSearch(new Set(l.sources), owner);
            if (this.covers) {
              // step aside so the nodes can be seen, and leave a way to put the tree back
              this.toggle(false, true);
              this.ctx.toast(`Showing the ${n === 1 ? 'node' : `${n} nodes`} behind that total`, { label: 'Clear', run: () => view.searchOwner === owner && this.onClearHighlight() });
            }
            view.frameNodes(l.sources.map((id) => model.nodes.get(id)!));
          }
          this.render();
        },
      },
      h('span', { html: statHtml(l.text) }),
      h('small', null, on ? 'shown' : `${n} node${n === 1 ? '' : 's'}`),
    );
  }

  private render() {
    this.dirty = false;
    const { build, model, view } = this.ctx;
    const c = build.cls;
    this.head.replaceChildren(h('div', { class: 'sum-title' }, c?.name ?? 'No class'), h('div', { class: 'sum-sub' }, build.asc?.name ?? (c ? 'No ascendancy chosen' : 'Choose a class to begin')));

    const t = attributeTotals(build);
    const by = build.attrNodes();
    const flexible = by.str.length + by.dex.length + by.int.length;
    this.attrs.replaceChildren(
      ...([
        ['Strength', t.str, 'str'],
        ['Dexterity', t.dex, 'dex'],
        ['Intelligence', t.int, 'int'],
      ] as const).map(([label, value, key]) => {
        const mine = by[key].length;
        // attribute nodes can grant any of the three: move one here without finding it on the tree
        const more =
          flexible > mine
            ? h('button', { class: 'attr-more', title: `Switch one attribute node to ${label}`, 'aria-label': `Switch one attribute node to ${label}`, onclick: () => build.shiftAttr(key) }, '+')
            : null;
        return h(
          'div',
          { class: 'attr', '--c': `var(--${key})` },
          h('span', null, label.slice(0, 3)),
          h('b', null, value),
          flexible ? h('small', null, `${mine} node${mine === 1 ? '' : 's'}`) : null,
          more,
        );
      }),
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
          h('section', { class: 'stat-group' }, h('h4', null, cat), groups.get(cat)!.map((l) => this.statLine(l))),
        ),
      );
    } else {
      const row = (n: TreeNode, cost: number | null) => {
        const v = build.view(n);
        return h(
          'button',
          {
            class: `node-row ${n.kind}`,
            'data-node': n.id,
            onclick: () => {
              if (this.covers) this.toggle(false);
              this.ctx.inspect({ type: 'node', node: n });
              view.flyToNode(n, Math.max(view.camera.zoom, 0.52));
            },
          },
          skillIcon(v.icon, n.kind, 30),
          // a suggestion is only useful if it says what it does
          h('div', null, h('b', null, cleanStat(v.name)), h('span', null, cost === null ? kindLabel(n, this.ctx).label : cleanStat(v.stats[0] ?? '').split('\n')[0] || kindLabel(n, this.ctx).label)),
          cost === null ? null : h('em', null, cost === 0 ? 'Free' : `${cost} pt${cost === 1 ? '' : 's'}`),
        );
      };
      // "what next?": the notables and keystones that would cost the least to reach from here
      const near = c
        ? model.nodeList
            .filter((n) => (n.kind === 'notable' || n.kind === 'keystone') && !n.ascendancy && !build.allocated.has(n.id) && build.costOf(n) !== null)
            .sort((a, b) => build.costOf(a)! - build.costOf(b)! || a.name.localeCompare(b.name))
            .slice(0, 8)
        : [];
      this.body.replaceChildren(
        picks.length ? h('section', { class: 'stat-group' }, h('h4', null, 'Taken'), picks.map((n) => row(n, null))) : empty('Keystones, notables and jewel sockets you take are listed here.'),
        near.length ? h('section', { class: 'stat-group' }, h('h4', null, 'Within reach'), near.map((n) => row(n, build.costOf(n)))) : '',
      );
    }
  }
}
