import type { KeywordEntry, SkillEntry } from '../data/glossary';
import { cleanStat, type TreeNode } from '../data/model';
import type { Ctx } from './context';
import { escapeHtml, h, isMac, svg } from './dom';
import { ICONS } from './icons';
import { skillIcon } from './sprites';

interface Group {
  nodes: TreeNode[];
  cursor: number;
  rank: number;
}

/** A result row: a glossary entry, or a group of identical nodes on the tree. */
type Item = { type: 'keyword'; entry: KeywordEntry } | { type: 'skill'; entry: SkillEntry } | { type: 'nodes'; group: Group };

const RANK: Record<string, number> = { keystone: 0, notable: 1, jewel: 2, normal: 3 };

/**
 * Live search: matches pulse on the tree while everything else dims; results fly the camera.
 * Keywords and granted skills that match by name are offered first and open in the detail card.
 */
export class Search {
  readonly el: HTMLElement;
  private input: HTMLInputElement;
  private count: HTMLElement;
  private list: HTMLElement;
  private items: Item[] = [];
  private active = 0;
  private timer = 0;
  private terms: string[] = [];

  constructor(private ctx: Ctx) {
    this.input = h('input', {
      type: 'text',
      placeholder: 'Search passives, stats, keywords…',
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-label': 'Search the passive tree',
    });
    this.count = h('span', { class: 'search-count' });
    this.list = h('div', { class: 'search-results glass' });
    this.el = h('div', { class: 'search' }, h('label', { class: 'search-field glass' }, svg(ICONS.search), this.input, this.count, h('kbd', null, '/')), this.list);

    this.input.addEventListener('input', () => {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.run(), 70);
    });
    this.input.addEventListener('focus', () => this.setOpen(this.terms.length > 0));
    this.input.addEventListener('blur', () => this.setOpen(false));
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        // the list folds away after a pick; an arrow brings it back where it was
        if (!this.el.classList.contains('open') && this.items.length) {
          this.setOpen(true);
          this.setActive(this.active);
        } else this.move(e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.go(this.active, e.metaKey || e.ctrlKey);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (this.input.value) this.clear();
        else this.input.blur();
      }
    });
    // keep focus in the field while clicking results
    this.list.addEventListener('pointerdown', (e) => e.preventDefault());
    // resting on a result shows where it is and what reaching it takes
    this.list.addEventListener('pointerover', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.result');
      if (row && e.pointerType !== 'touch') this.setActive(Number(row.dataset.i), false);
    });
    this.list.addEventListener('pointerleave', () => this.point(null));
    ctx.build.on((e) => {
      if (e.type === 'class' || e.type === 'ascendancy' || e.type === 'load') this.run();
    });
  }

  focus() {
    this.input.focus();
    this.input.select();
  }

  clear() {
    this.input.value = '';
    this.run();
  }

  private setOpen(open: boolean) {
    this.el.classList.toggle('open', open);
    if (!open) this.point(null);
  }

  /**
   * A node as the chosen class sees it. Each class swaps a few nodes for its own, with another
   * name and other stats, and it is those that must be searched and shown.
   */
  private seen(n: TreeNode): { name: string; stats: string[]; search: string; swapped: boolean } {
    const o = this.ctx.build.cls?.overrides.get(n.id);
    if (!o) return { name: n.name, stats: n.stats, search: n.search, swapped: false };
    return { name: o.name, stats: o.stats, search: [o.name, ...o.stats.map(cleanStat)].join('\n').toLowerCase(), swapped: true };
  }

  private pointed = false;

  /** Light a result's node and its route on the tree while the list is being browsed. */
  private point(i: number | null) {
    const it = i === null ? undefined : this.items[i];
    const n = it?.type === 'nodes' ? it.group.nodes[it.group.cursor % it.group.nodes.length] : null;
    if (!n && !this.pointed) return;
    this.pointed = !!n;
    this.ctx.view.showNode(n);
  }

  /** Put this search's highlight back on the tree after something else borrowed it. */
  reapply() {
    this.run(true);
  }

  private run(keepList = false) {
    const { model, build, view, codex } = this.ctx;
    const q = this.input.value.trim().toLowerCase();
    this.terms = q.length >= 2 ? q.split(/\s+/) : [];
    if (!this.terms.length) {
      this.items = [];
      this.count.textContent = '';
      this.setOpen(false);
      view.setSearch(null);
      return;
    }
    const byKey = new Map<string, Group>();
    const ids = new Set<number>();
    for (const n of model.nodeList) {
      if (n.kind === 'mastery' || n.kind === 'classStart' || n.kind === 'ascStart' || !build.isAvailable(n)) continue;
      const as = this.seen(n);
      if (!this.terms.every((t) => as.search.includes(t))) continue;
      ids.add(n.id);
      const key = `${as.name}|${as.stats.join('|')}`;
      const g = byKey.get(key);
      if (g) g.nodes.push(n);
      else byKey.set(key, { nodes: [n], cursor: 0, rank: (RANK[n.kind] ?? 3) + (as.name.toLowerCase().includes(q) ? 0 : 0.5) });
    }
    // within a group of identical passives, lead with the copy nearest the build...
    const far = (n: TreeNode) => build.costOf(n) ?? Infinity;
    for (const g of byKey.values()) if (g.nodes.length > 1) g.nodes.sort((a, b) => far(a) - far(b));
    // ...and among results of the same kind, the nearest comes first
    const groups = [...byKey.values()].sort((a, b) => a.rank - b.rank || far(a.nodes[0]) - far(b.nodes[0]) || this.seen(a.nodes[0]).name.localeCompare(this.seen(b.nodes[0]).name)).slice(0, 60);
    const found = codex.find(q, 3);
    this.count.textContent = `${ids.size} match${ids.size === 1 ? '' : 'es'}`;
    view.setSearch(ids);
    if (keepList) return;
    this.items = [
      ...found.keywords.map((entry): Item => ({ type: 'keyword', entry })),
      ...found.skills.slice(0, 2).map((entry): Item => ({ type: 'skill', entry })),
      ...groups.map((group): Item => ({ type: 'nodes', group })),
    ];
    // Enter should still jump to the tree when the tree has an answer
    this.active = Math.max(0, this.items.findIndex((it) => it.type === 'nodes'));
    this.render();
    this.setOpen(document.activeElement === this.input);
  }

  /** How far a result is from the build, so the nearest answer can be picked without visiting each. */
  private costTag(n: TreeNode): HTMLElement | null {
    const { build } = this.ctx;
    if (!build.cls) return null;
    if (build.allocated.has(n.id)) return h('span', { class: 'r-cost taken' }, 'Allocated');
    const cost = build.costOf(n);
    return cost === null ? null : h('span', { class: 'r-cost' }, cost === 0 ? 'Free' : `${cost} pt${cost === 1 ? '' : 's'}`);
  }

  private mark(text: string) {
    let html = escapeHtml(text);
    for (const t of this.terms) {
      const re = new RegExp(escapeHtml(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      html = html.replace(re, (m) => `\u0001${m}\u0002`);
    }
    return html.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
  }

  private render() {
    if (!this.items.length) {
      this.list.replaceChildren(h('div', { class: 'search-empty' }, 'Nothing on the tree matches that.'));
      return;
    }
    const firstNode = this.items.findIndex((it) => it.type === 'nodes');
    const rows: HTMLElement[] = [];
    this.items.forEach((it, i) => {
      if (i === 0 && it.type !== 'nodes') rows.push(h('div', { class: 'search-label' }, 'Glossary'));
      if (i === firstNode && firstNode > 0) rows.push(h('div', { class: 'search-label' }, 'On the tree'));
      rows.push(it.type === 'nodes' ? this.nodeRow(it.group, i) : this.glossaryRow(it, i));
    });
    if (firstNode < 0) rows.push(h('div', { class: 'search-empty' }, 'Nothing on the tree matches that.'));
    else if (!matchMedia('(pointer: coarse)').matches) {
      const key = (k: string) => h('kbd', null, k);
      rows.push(h('div', { class: 'search-keys' }, h('span', null, key('↵'), 'show'), h('span', null, key(isMac ? '⌘' : 'Ctrl'), key('↵'), 'allocate'), h('span', null, key('↑'), key('↓'), 'browse')));
    }
    this.list.replaceChildren(...rows);
  }

  private glossaryRow(it: Exclude<Item, { type: 'nodes' }>, i: number): HTMLElement {
    const { codex } = this.ctx;
    const text = it.type === 'keyword' ? it.entry.text : it.entry.desc ?? it.entry.tags;
    const url = it.type === 'skill' ? codex.iconUrl(it.entry) : null;
    const art = h('i', { class: `r-glyph${url ? ' art' : ''}` }, url ? null : it.entry.name.slice(0, 1));
    if (url) art.style.backgroundImage = `url("${url}")`;
    return h(
      'button',
      { class: `result gloss${i === this.active ? ' active' : ''}`, 'data-i': i, onclick: () => this.go(i), tabindex: '-1' },
      art,
      h('div', { style: { minWidth: '0' } }, h('div', { class: 'r-name', html: this.mark(it.entry.name) }), h('div', { class: 'r-sub' }, cleanStat(text).replace(/\s*\n+\s*/g, ' '))),
      h('span', { class: 'r-tag gloss' }, it.type === 'keyword' ? 'Keyword' : 'Skill'),
    );
  }

  private nodeRow(g: Group, i: number): HTMLElement {
    const n = g.nodes[0];
    const v = this.ctx.build.view(n);
    const as = this.seen(n);
    const stats = [...as.stats, ...(as.swapped ? [] : n.variants.flat())].map(cleanStat);
    const hit = stats.find((s) => this.terms.some((t) => s.toLowerCase().includes(t))) ?? stats[0] ?? '';
    const tag = n.kind === 'keystone' ? 'Keystone' : n.kind === 'notable' ? 'Notable' : n.kind === 'jewel' ? 'Jewel' : g.nodes.length > 1 ? `×${g.nodes.length}` : '';
    return h(
      'button',
      { class: `result${i === this.active ? ' active' : ''}`, 'data-i': i, onclick: () => this.go(i), tabindex: '-1' },
      skillIcon(v.icon, n.kind, 28),
      h('div', { style: { minWidth: '0' } }, h('div', { class: 'r-name', html: this.mark(cleanStat(as.name)) }), h('div', { class: 'r-sub', html: this.mark(hit.replace(/\n/g, ' · ')) })),
      h('span', { class: 'r-side' }, h('span', { class: `r-tag ${n.kind}` }, tag), this.costTag(n)),
    );
  }

  private setActive(i: number, scroll = true) {
    this.active = i;
    for (const row of this.list.querySelectorAll<HTMLElement>('.result')) {
      const on = Number(row.dataset.i) === i;
      row.classList.toggle('active', on);
      if (on && scroll) row.scrollIntoView({ block: 'nearest' });
    }
    if (this.el.classList.contains('open')) this.point(i);
  }

  private move(d: number) {
    if (!this.items.length) return;
    this.setActive((this.active + d + this.items.length) % this.items.length);
  }

  private go(i: number, allocate = false) {
    const it = this.items[i];
    if (!it) return;
    this.setActive(i, false);
    if (it.type === 'nodes') {
      const { view, build } = this.ctx;
      const g = it.group;
      const n = g.nodes[g.cursor++ % g.nodes.length];
      // fold the list away so the node it flies to is not hidden behind it, and open its card:
      // what it does, what reaching it costs and the button to take it are then one step away
      this.setOpen(false);
      this.ctx.inspect({ type: 'node', node: n });
      view.flyToNode(n, Math.max(view.camera.zoom, 0.52), 1.15);
      if (allocate && !build.allocated.has(n.id)) view.toggle(n);
      // on a phone the keyboard would sit on top of the card
      if (matchMedia('(pointer: coarse)').matches) this.input.blur();
      return;
    }
    // a glossary entry opens in the detail card; the field lets go so the card can be read
    this.ctx.inspect(it.type === 'keyword' ? { type: 'keyword', id: it.entry.id } : { type: 'skill', name: it.entry.name });
    this.input.blur();
  }
}
