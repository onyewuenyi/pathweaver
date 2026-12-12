import gsap from 'gsap';
import { Catalog, GEM_COLOUR, gemName, itemName } from '../data/catalog';
import { Build } from '../state/build';
import { isEmptyLoadout, SLOTS } from '../state/loadout';
import { aggregateStats, type StatLine } from '../state/stats';
import type { Ctx } from './context';
import { escapeHtml, h, svg } from './dom';
import { ICONS } from './icons';

interface StatDiff {
  text: string;
  /** > 0: this build has more of it; < 0: the other one does */
  sign: number;
  category: string;
}

/** Fill a template's # marks with values, keeping the sign each mark asks for. */
function fill(template: string, values: number[]): string {
  let i = 0;
  return template.replace(/[+-]?#/g, (m) => {
    const v = Math.round((values[i++] ?? 0) * 100) / 100;
    return m.startsWith('+') || m.startsWith('-') ? `${v < 0 ? '-' : '+'}${Math.abs(v)}` : String(Math.abs(v));
  });
}

/** Stat lines that differ between two sets, as "what this build has over that one". */
export function statDiff(mine: StatLine[], theirs: StatLine[]): StatDiff[] {
  const key = (l: StatLine) => l.template.toLowerCase();
  const a = new Map(mine.map((l) => [key(l), l]));
  const b = new Map(theirs.map((l) => [key(l), l]));
  const out: StatDiff[] = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k);
    const y = b.get(k);
    const line = (x ?? y)!;
    if (!line.template.includes('#')) {
      // a keystone's text, say: present on one side only
      if (x && y) continue;
      out.push({ text: line.template, sign: x ? 1 : -1, category: line.category });
      continue;
    }
    const n = Math.max(x?.values.length ?? 0, y?.values.length ?? 0);
    const d = Array.from({ length: n }, (_, i) => (x?.values[i] ?? 0) - (y?.values[i] ?? 0));
    if (d.every((v) => Math.abs(v) < 1e-9)) continue;
    const sign = Math.sign(d.find((v) => Math.abs(v) > 1e-9)!);
    out.push({ text: fill(line.template, d.map(Math.abs)), sign, category: line.category });
  }
  return out.sort((p, q) => p.category.localeCompare(q.category) || q.sign - p.sign || p.text.localeCompare(q.text));
}

/**
 * Side-by-side reading of the build on screen and a saved one: which nodes each takes that the
 * other does not (lit on the tree, one side at a time) and every stat total that differs.
 */
export class Compare {
  readonly el = h('div', { class: 'compare glass', role: 'dialog', 'aria-label': 'Compare builds' });
  isOpen = false;
  onClearHighlight: () => void = () => {};
  private other: { name: string; code: string; self: string } | null = null;

  constructor(private ctx: Ctx) {
    ctx.root.append(this.el);
    ctx.build.on((e) => {
      if (!this.isOpen || e.type === 'loadout') return;
      // a stage comparison was taken against the stage then on screen; switching makes it stale
      if (e.type === 'load' && this.other?.self === 'this stage') this.close();
      else this.render();
    });
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
    });
  }

  /** `self` names the tree on screen: "this build", or "this stage" when comparing stages. */
  open(name: string, code: string, self = 'this build') {
    this.other = { name, code, self };
    this.isOpen = true;
    this.el.classList.add('open');
    this.inset(true);
    this.render();
    gsap.fromTo(this.el, { opacity: 0, y: -8 }, { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out' });
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.classList.remove('open');
    this.inset(false);
    if (this.ctx.view.searchOwner.startsWith('compare:')) this.onClearHighlight();
  }

  /** Keep framed nodes clear of the panel (and of the summary drawer, which it sits beside). */
  private inset(open: boolean) {
    const cam = this.ctx.view.camera;
    if (cam.width <= 760) return;
    const drawer = this.ctx.root.classList.contains('summary-open') ? 362 : 0;
    cam.inset.right = drawer + (open ? 414 : 0);
  }

  private light(side: 'here' | 'there', only: number[]) {
    const { view, model } = this.ctx;
    view.setSearch(new Set(only), `compare:${side}`);
    if (only.length) view.frameNodes(only.map((id) => model.nodes.get(id)!));
  }

  private render() {
    const { build, model } = this.ctx;
    if (!this.other) return;
    const them = new Build(model);
    if (!them.decode(this.other.code, true)) {
      this.el.replaceChildren(h('p', null, 'That build could not be read.'));
      return;
    }
    const isStart = (id: number) => {
      const k = model.nodes.get(id)!.kind;
      return k === 'classStart' || k === 'ascStart';
    };
    const here = [...build.allocated].filter((id) => !them.allocated.has(id) && !isStart(id));
    const there = [...them.allocated].filter((id) => !build.allocated.has(id) && !isStart(id));
    const diffs = statDiff(aggregateStats(build), aggregateStats(them));
    const sameClass = them.classIndex === build.classIndex;
    const usedA = build.pointsUsed();
    const usedB = them.pointsUsed();

    const side = (key: 'here' | 'there', label: string, ids: number[]) =>
      h(
        'button',
        {
          class: `cmp-side ${key}${this.ctx.view.searchOwner === `compare:${key}` ? ' on' : ''}`,
          disabled: !ids.length,
          onclick: () => (this.light(key, ids), this.render()),
        },
        h('b', null, ids.length),
        h('span', null, label),
      );

    this.el.replaceChildren(
      h(
        'div',
        { class: 'cmp-head' },
        h('div', null, h('small', null, 'Comparing with'), h('b', null, this.other.name)),
        h('button', { class: 'cx-btn', 'aria-label': 'Stop comparing', title: 'Stop comparing  Esc', onclick: () => this.close() }, svg(ICONS.close)),
      ),
      h(
        'p',
        { class: 'cmp-sub' },
        `${usedA.main + usedA.asc} points here, ${usedB.main + usedB.asc} there`,
        sameClass ? '' : ` · ${them.cls?.name ?? 'another class'}, so starts differ`,
      ),
      h('div', { class: 'cmp-sides' }, side('here', `nodes only ${this.other.self} takes`, here), side('there', `nodes only “${this.other.name}” takes`, there)),
      h(
        'div',
        { class: 'cmp-stats' },
        this.loadoutDiff(them),
        diffs.length
          ? h(
            'div',
            null,
            h('h4', null, 'Stat differences', h('small', null, 'more on ', h('span', { class: 'cmp-key more' }, this.other.self), ' or ', h('span', { class: 'cmp-key less' }, 'the other'))),
            h(
              'ul',
              null,
              diffs.map((d) => h('li', { class: d.sign > 0 ? 'more' : 'less', title: d.sign > 0 ? 'This build has more' : `“${this.other!.name}” has more`, html: `<i>●</i><span>${escapeHtml(d.text).replace(/[+-]?\d+(?:\.\d+)?%?/g, '<b>$&</b>')}</span>` })),
            ),
          )
          : h('p', { class: 'cmp-sub' }, 'Their stat totals are the same.'),
      ),
    );
  }

  /** Where the two loadouts part: level, skills only one side uses, and slots holding different items. */
  private loadoutDiff(them: Build): HTMLElement | null {
    const a = this.ctx.build.loadout;
    const b = them.loadout;
    // a stage comparison shares one loadout, and a bare tree link carries none: nothing to say
    if (isEmptyLoadout(b) || a === b) return null;
    const cat = Catalog.peek();
    // names come from the catalog: load it once and draw again
    if (!cat) void Catalog.load().then(() => this.isOpen && this.render());
    const nameOf = (id: string) => gemName(id, cat?.gems.get(id));
    const itemOf = (it: { kind: 'unique' | 'base'; id: string }) => itemName(it, cat?.item(it.kind, it.id));
    const mine = new Set(a.skills.map((s) => s.gem));
    const theirs = new Set(b.skills.map((s) => s.gem));
    const onlyHere = [...mine].filter((g) => !theirs.has(g));
    const onlyThere = [...theirs].filter((g) => !mine.has(g));
    const gear = SLOTS.filter((s) => (a.gear[s.id]?.id ?? '') !== (b.gear[s.id]?.id ?? ''));
    const rows: HTMLElement[] = [];
    if (a.level !== b.level) rows.push(h('p', { class: 'cmp-sub' }, `Level ${a.level} here, ${b.level} there`));
    const chips = (ids: string[], cls: string) =>
      ids.map((id) => h('span', { class: `cmp-gem ${cls}`, '--c': cat?.gems.get(id) ? GEM_COLOUR[cat.gems.get(id)!.c] : 'var(--line-strong)' }, nameOf(id)));
    if (onlyHere.length || onlyThere.length)
      rows.push(h('div', { class: 'cmp-gems' }, chips(onlyHere, 'more'), chips(onlyThere, 'less')));
    if (gear.length)
      rows.push(
        h(
          'ul',
          { class: 'cmp-gear' },
          gear.map((s) =>
            h(
              'li',
              null,
              h('small', null, s.label),
              h('span', { class: 'more' }, a.gear[s.id] ? itemOf(a.gear[s.id]!) : '—'),
              h('span', { class: 'less' }, b.gear[s.id] ? itemOf(b.gear[s.id]!) : '—'),
            ),
          ),
        ),
      );
    return h(
      'div',
      { class: 'cmp-loadout' },
      h('h4', null, 'Loadout', h('small', null, rows.length ? 'skills and gear that differ' : 'the same skills and gear')),
      ...rows,
    );
  }
}
