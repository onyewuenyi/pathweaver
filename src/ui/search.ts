import type { KeywordEntry, SkillEntry } from '../data/glossary';
import { cleanStat, type TreeNode } from '../data/model';
import type { Ctx } from './context';
import { escapeHtml, h, svg } from './dom';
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
        this.move(e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.go(this.active);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (this.input.value) this.clear();
        else this.input.blur();
      }
    });
    // keep focus in the field while clicking results
    this.list.addEventListener('pointerdown', (e) => e.preventDefault());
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
      if (!this.terms.every((t) => n.search.includes(t))) continue;
      ids.add(n.id);
      const key = `${n.name}|${n.stats.join('|')}`;
      const g = byKey.get(key);
      if (g) g.nodes.push(n);
      else byKey.set(key, { nodes: [n], cursor: 0, rank: (RANK[n.kind] ?? 3) + (n.name.toLowerCase().includes(q) ? 0 : 0.5) });
    }
    const groups = [...byKey.values()].sort((a, b) => a.rank - b.rank || a.nodes[0].name.localeCompare(b.nodes[0].name)).slice(0, 60);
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
    const stats = [...n.stats, ...n.variants.flat()].map(cleanStat);
    const hit = stats.find((s) => this.terms.some((t) => s.toLowerCase().includes(t))) ?? stats[0] ?? '';
    const tag = n.kind === 'keystone' ? 'Keystone' : n.kind === 'notable' ? 'Notable' : n.kind === 'jewel' ? 'Jewel' : g.nodes.length > 1 ? `×${g.nodes.length}` : '';
    return h(
      'button',
      { class: `result${i === this.active ? ' active' : ''}`, 'data-i': i, onclick: () => this.go(i), tabindex: '-1' },
      skillIcon(v.icon, n.kind, 28),
      h('div', { style: { minWidth: '0' } }, h('div', { class: 'r-name', html: this.mark(cleanStat(n.name)) }), h('div', { class: 'r-sub', html: this.mark(hit.replace(/\n/g, ' · ')) })),
      h('span', { class: `r-tag ${n.kind}` }, tag),
    );
  }

  private setActive(i: number) {
    this.active = i;
    for (const row of this.list.querySelectorAll<HTMLElement>('.result')) {
      const on = Number(row.dataset.i) === i;
      row.classList.toggle('active', on);
      if (on) row.scrollIntoView({ block: 'nearest' });
    }
  }

  private move(d: number) {
    if (!this.items.length) return;
    this.setActive((this.active + d + this.items.length) % this.items.length);
  }

  private go(i: number) {
    const it = this.items[i];
    if (!it) return;
    this.setActive(i);
    if (it.type === 'nodes') {
      const g = it.group;
      const n = g.nodes[g.cursor++ % g.nodes.length];
      this.ctx.view.flyToNode(n, Math.max(this.ctx.view.camera.zoom, 0.52), 1.15);
      return;
    }
    // a glossary entry opens in the detail card; the field lets go so the card can be read
    this.ctx.inspect(it.type === 'keyword' ? { type: 'keyword', id: it.entry.id } : { type: 'skill', name: it.entry.name });
    this.input.blur();
  }
}
