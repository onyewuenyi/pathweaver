import gsap from 'gsap';
import { artUrl, Catalog, GEM_COLOUR, gemName, itemName, type BaseItem, type Gem, type UniqueItem } from '../data/catalog';
import { gemByName, ItemIndex, looksLikeItem, parseGameGem, parseItemText, type GemText } from '../state/itemtext';
import { requirementCheck } from '../state/requirements';
import { gemGrade, MAX_GEM_LEVEL, MAX_LEVEL, MAX_QUALITY, MAX_SKILLS, MAX_SUPPORTS, SLOTS, type GearItem, type SkillGroup, type SlotId } from '../state/loadout';
import { themeFor } from '../theme';
import type { Build } from '../state/build';
import type { Ctx } from './context';
import { h, svg, trapTab } from './dom';
import { depth, still, swingIn, type Depth } from './fx';
import { ICONS } from './icons';
import { markup } from './markup';
import { classThumb, skillIcon } from './sprites';

type Tab = 'skills' | 'gear' | 'notes';
type Picking =
  | { kind: 'gem'; group: number }
  | { kind: 'support'; group: number; index: number }
  /** a gear slot, or the id of a jewel socket on the tree */
  | { kind: 'item'; slot: SlotId | number; tab: 'unique' | 'base' };
/** What the side panel is about. */
type Selected = { kind: 'slot'; slot: SlotId } | { kind: 'jewel'; id: number } | { kind: 'skill'; group: number } | { kind: 'support'; group: number; index: number };

/** Rows shown at once in a picker: enough to browse, few enough to stay instant. */
const LIST_MAX = 90;

const TAG_LABEL = (t: string) => t.replace(/_/g, ' ');
const plain = (t: string) => t.replace(/\[([^\]|]+\|)?([^\]]+)\]/g, '$2');

/** An icon from the game art, with a lettered stand-in until (or unless) it loads. */
export function art(path: string, label: string, cls: string, colour?: string): HTMLElement {
  const box = h('span', { class: `art ${cls}`, '--c': colour ?? 'var(--line-strong)' }, h('i', null, label.slice(0, 1)));
  if (path) {
    const img = h('img', { src: artUrl(path), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', draggable: 'false' });
    img.addEventListener('load', () => box.classList.add('loaded'));
    img.addEventListener('error', () => img.remove());
    box.append(img);
  }
  return box;
}

export function gemArt(g: Gem | undefined, _id: string, cls = 'gem-art'): HTMLElement {
  return art(g?.i ?? '', g?.n ?? '?', cls, g ? GEM_COLOUR[g.c] : undefined);
}

export function itemProps(b: BaseItem | undefined): string {
  return itemPropList(b).join(' · ');
}

function itemPropList(b: BaseItem | undefined): string[] {
  const p = b?.p;
  if (!p) return [];
  const out: string[] = [];
  if (p.pd) out.push(`${p.pd} physical`);
  if (p.as) out.push(`${p.as} APS`);
  if (p.cr) out.push(`${p.cr}% crit`);
  if (p.ar) out.push(`${p.ar} armour`);
  if (p.ev) out.push(`${p.ev} evasion`);
  if (p.es) out.push(`${p.es} energy shield`);
  if (p.bl) out.push(`${p.bl}% block`);
  if (p.lf) out.push(`${p.lf} life`);
  if (p.mn) out.push(`${p.mn} mana`);
  return out;
}

/** Item art at full size, for the paper doll and the item card. */
function itemImage(path: string, cls: string): HTMLElement | null {
  if (!path) return null;
  const img = h('img', { class: cls, src: artUrl(path), alt: '', decoding: 'async', referrerpolicy: 'no-referrer', draggable: 'false' });
  img.addEventListener('load', () => img.classList.add('loaded'));
  img.addEventListener('error', () => img.remove());
  return img;
}

/**
 * Match a query against a name first, then anything else it carries. Lower is better; -1 is no
 * match. Whole words beat fragments, so "bow" finds bows before crossbows.
 */
function score(q: string, name: string, rest: string): number {
  if (!q) return 2;
  const n = name.toLowerCase();
  const r = rest.toLowerCase();
  const wordStart = (t: string) => t.split(/[\s'·,.-]+/).some((w) => w.startsWith(q));
  if (n.startsWith(q)) return 0;
  if (wordStart(n)) return 1;
  if (wordStart(r)) return 2;
  if (n.includes(q)) return 3;
  return r.includes(q) ? 4 : -1;
}

/** Where each slot sits on the paper doll, after the game's own inventory. */
const DOLL: { area: string; slot: SlotId; setB?: SlotId; label: string }[] = [
  { area: 'w1', slot: 'weapon', setB: 'weaponB', label: 'Weapon' },
  { area: 'w2', slot: 'offhand', setB: 'offhandB', label: 'Off hand' },
  { area: 'he', slot: 'helmet', label: 'Helmet' },
  { area: 'bo', slot: 'body', label: 'Body armour' },
  { area: 'am', slot: 'amulet', label: 'Amulet' },
  { area: 'r1', slot: 'ring1', label: 'Ring' },
  { area: 'r2', slot: 'ring2', label: 'Ring' },
  { area: 'gl', slot: 'gloves', label: 'Gloves' },
  { area: 'be', slot: 'belt', label: 'Belt' },
  { area: 'bt', slot: 'boots', label: 'Boots' },
  { area: 'f1', slot: 'flask1', label: 'Life flask' },
  { area: 'f2', slot: 'flask2', label: 'Mana flask' },
];
const CHARMS: SlotId[] = ['charm1', 'charm2', 'charm3'];
/** A base to show faintly in an empty slot, so the doll reads as a body before it is dressed. */
const GHOST: Partial<Record<SlotId, string>> = {
  weapon: 'weapon2',
  offhand: 'offhand',
  helmet: 'helmet',
  body: 'body',
  amulet: 'amulet',
  ring1: 'ring',
  ring2: 'ring',
  gloves: 'gloves',
  belt: 'belt',
  boots: 'boots',
  flask1: 'flask',
  flask2: 'flask',
  charm1: 'charm',
  charm2: 'charm',
  charm3: 'charm',
};

/** Level and quality on the gem itself, as the game shows them. */
export function gemBadge(s: SkillGroup): HTMLElement | null {
  if (!s.lv && !s.q) return null;
  return h('span', { class: 'gem-badge', title: gemGrade(s) }, s.lv ? String(s.lv) : '', s.q ? h('small', null, `${s.lv ? '/' : 'q'}${s.q}`) : null);
}

/** Whether the reader asked for less motion: the window then fades in, without sliding or staggering. */

/** One floating tooltip for whatever piece of equipment the pointer rests on, as in the game. */
let tip: HTMLElement | null = null;
function itemTip(el: HTMLElement, it: GearItem, cat: Catalog | null, label: string, needs: string[] | undefined) {
  const show = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const item = cat?.item(it.kind, it.id);
    const u = it.kind === 'unique' ? (item as UniqueItem | undefined) : undefined;
    const b = it.kind === 'base' ? (item as BaseItem | undefined) : undefined;
    tip ??= document.body.appendChild(h('div', { class: 'itip', role: 'tooltip' }));
    const mods = it.mods.filter((m) => m.trim());
    tip.className = `itip${u ? ' unique' : ''}`;
    tip.style.removeProperty('--ic');
    tip.replaceChildren(
      h('div', { class: 'itip-head' }, h('b', null, itemName(it, item)), h('span', null, u?.b ?? item?.c ?? label)),
      h(
        'div',
        { class: 'itip-body' },
        itemPropList(b).length ? h('div', { class: 'itip-props' }, itemPropList(b).join(' · ')) : null,
        (() => {
          const req = [item?.lv && item.lv > 1 ? `Level ${item.lv}` : '', ...(item?.rq ?? []).map((v, i) => (v ? `${v} ${['Str', 'Dex', 'Int'][i]}` : ''))].filter(Boolean);
          return req.length ? h('div', { class: 'itip-req' }, `Requires ${req.join(', ')}`) : null;
        })(),
        u?.im?.length ? h('ul', { class: 'implicit' }, u.im.map((m) => h('li', null, plain(m)))) : null,
        u?.m?.length ? h('ul', null, u.m.map((m) => h('li', null, plain(m)))) : null,
        mods.length ? h('ul', { class: 'yours' }, mods.map((m) => h('li', null, m))) : null,
        needs?.length ? h('p', { class: 'itip-needs' }, `Needs ${needs.join(', ')}`) : null,
      ),
    );
    tip.classList.add('on');
    move(e);
  };
  const move = (e: PointerEvent) => {
    if (!tip) return;
    const r = tip.getBoundingClientRect();
    const x = Math.max(8, e.clientX + 18 + r.width > innerWidth - 8 ? e.clientX - r.width - 18 : e.clientX + 18);
    const y = Math.max(8, Math.min(innerHeight - r.height - 8, e.clientY - 24));
    tip.style.transform = `translate(${x}px, ${y}px)`;
  };
  const hide = () => tip?.classList.remove('on');
  el.addEventListener('pointerenter', show);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerleave', hide);
  el.addEventListener('pointerdown', hide);
}

/** The same floating card for a gem: what it is and what it does. */
export function gemTip(el: HTMLElement, g: Gem | undefined, extra = '') {
  if (!g) return;
  el.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    tip ??= document.body.appendChild(h('div', { class: 'itip', role: 'tooltip' }));
    tip.className = 'itip gem';
    tip.style.setProperty('--ic', GEM_COLOUR[g.c]);
    tip.replaceChildren(
      h('div', { class: 'itip-head' }, h('b', null, g.n), h('span', null, [g.t === 's' ? 'Support gem' : g.t === 'p' ? 'Spirit gem' : 'Skill gem', extra].filter(Boolean).join(' · '))),
      h(
        'div',
        { class: 'itip-body' },
        g.tags.length ? h('div', { class: 'itip-props' }, g.tags.slice(0, 6).map(TAG_LABEL).join(' · ')) : null,
        g.d ? h('p', { class: 'itip-desc' }, plain(g.d)) : null,
        g.s.length ? h('ul', null, g.s.slice(0, 8).map((m) => h('li', null, plain(m)))) : null,
      ),
    );
    tip.classList.add('on');
  });
  el.addEventListener('pointermove', (e) => {
    if (!tip) return;
    const r = tip.getBoundingClientRect();
    const x = Math.max(8, e.clientX + 18 + r.width > innerWidth - 8 ? e.clientX - r.width - 18 : e.clientX + 18);
    const y = Math.max(8, Math.min(innerHeight - r.height - 8, e.clientY - 24));
    tip.style.transform = `translate(${x}px, ${y}px)`;
  });
  el.addEventListener('pointerleave', () => tip?.classList.remove('on'));
  el.addEventListener('pointerdown', () => tip?.classList.remove('on'));
}

/** Hide the floating item tooltip, for when the window under it closes. */
export function hideItemTip() {
  tip?.classList.remove('on');
}

/** A base type of the slot's kind, drawn faintly while the slot is empty. */
function ghostArt(cat: Catalog | null, slot: SlotId): string {
  const fam = GHOST[slot];
  if (!fam || !cat) return '';
  return cat.baseList.find((b) => b.f === fam && b.i)?.i ?? '';
}

/**
 * The equipment laid out as in the game's inventory. The loadout window edits through it; the
 * build sheet shows it read-only, with each slot opening the window on that item.
 */
export function paperDoll(o: {
  build: Build;
  cat: Catalog | null;
  selected?: SlotId | null;
  weaponSet?: 'I' | 'II';
  readOnly?: boolean;
  onSet?: (s: 'I' | 'II') => void;
  onSlot: (slot: SlotId, filled: boolean) => void;
}): HTMLElement {
  hideItemTip(); // the slots it was pointing at are about to be redrawn
  const { build, cat } = o;
  const l = build.loadout;
  const shortfalls = requirementCheck(build, cat).short;
  const short = new Set(shortfalls.map((s) => s.slot));
  const setB = o.weaponSet === 'II';
  const tile = (slot: SlotId, area: string, label: string, extra = '') => {
    const it = l.gear[slot];
    const item = it && cat ? cat.item(it.kind, it.id) : undefined;
    const name = it ? itemName(it, item) : undefined;
    const on = o.selected === slot;
    const ghost = !it ? ghostArt(cat, slot) : '';
    const btn = h(
      'button',
      {
        class: `slot ${extra}${it ? ' full' : ''}${it?.kind === 'unique' ? ' unique' : ''}${on ? ' on' : ''}${short.has(slot) ? ' warn' : ''}`,
        style: area ? `grid-area:${area}` : null,
        title: name ? `${name}${item && it?.kind === 'unique' && (item as UniqueItem).b ? ` · ${(item as UniqueItem).b}` : ''}` : null,
        'aria-label': `${label}: ${name ?? 'empty'}`,
        'aria-pressed': o.readOnly ? null : String(on),
        disabled: o.readOnly && !it,
        onclick: () => o.onSlot(slot, !!it),
      },
      h('span', { class: 'slot-frame' }),
      it ? itemImage(item?.i ?? '', 'slot-img') : ghost ? itemImage(ghost, 'slot-ghost') : null,
      it && !item?.i ? h('span', { class: 'slot-letter' }, item ? item.n.slice(0, 1) : '?') : null,
      h('span', { class: 'slot-label' }, it ? h('b', null, name) : null, h('small', null, label)),
      short.has(slot) ? h('span', { class: 'slot-warn' }, '!') : null,
    );
    if (it) {
      btn.removeAttribute('title');
      itemTip(btn, it, cat, label, shortfalls.find((x) => x.slot === slot)?.needs);
    }
    return btn;
  };
  const hasSetB = !!(l.gear.weaponB || l.gear.offhandB);
  const doll = h(
    'div',
    { class: `doll${o.readOnly ? ' read' : ''}`, onkeydown: (e: KeyboardEvent) => stepSlot(e, doll) },
    ...DOLL.map((d) => tile(setB && d.setB ? d.setB : d.slot, d.area, d.setB && setB ? `${d.label} II` : d.label, d.area === 'w1' || d.area === 'w2' ? 'tall' : ['r1', 'r2', 'am'].includes(d.area) ? 'compact' : '')),
    h('div', { class: 'doll-charms', style: 'grid-area:ch' }, ...CHARMS.map((s, i) => tile(s, '', `Charm ${i + 1}`, 'small'))),
    o.readOnly && !hasSetB
      ? h('div', { style: 'grid-area:ws' })
      : h(
          'div',
          { class: 'doll-sets', style: 'grid-area:ws', role: 'group', 'aria-label': 'Weapon set' },
          (['I', 'II'] as const).map((s) => h('button', { class: (o.weaponSet ?? 'I') === s ? 'on' : '', 'aria-pressed': String((o.weaponSet ?? 'I') === s), title: `Weapon set ${s}`, onclick: () => o.onSet?.(s) }, s)),
        ),
  );
  return doll;
}

/** Arrow keys move between slots by where they sit, as a pointer would. */
function stepSlot(e: KeyboardEvent, doll: HTMLElement) {
  const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
  const from = (e.target as HTMLElement).closest<HTMLElement>('.slot');
  if (!dir || !from) return;
  const a = from.getBoundingClientRect();
  const [fx, fy] = [a.left + a.width / 2, a.top + a.height / 2];
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of doll.querySelectorAll<HTMLElement>('.slot:not(:disabled)')) {
    if (el === from) continue;
    const r = el.getBoundingClientRect();
    // distance to the slot's nearest edge that way, and how far off the line it sits
    const along = dir[0] ? (dir[0] > 0 ? r.left - a.right : a.left - r.right) : dir[1] > 0 ? r.top - a.bottom : a.top - r.bottom;
    if (along < -2) continue;
    const across = dir[0] ? Math.max(0, r.top - fy, fy - r.bottom) : Math.max(0, r.left - fx, fx - r.right);
    if (across > Math.max(along, 0) * 1.2 + 8) continue;
    const score = along + across * 2;
    if (score < bestScore) (bestScore = score), (best = el);
  }
  if (best) {
    e.preventDefault();
    best.focus();
  }
}

/**
 * The character: an almost full-screen window over the tree with the equipment laid out as in the
 * game, the skill gems with their linked supports, and notes. Whatever is chosen opens beside it
 * (below it on a phone) with every detail, and with a search to change it. All of it rides in the
 * share link.
 */
export class LoadoutPanel {
  readonly el: HTMLElement;
  isOpen = false;
  onToggle: (open: boolean) => void = () => {};
  onShare: () => void = () => {};
  onCopyText: () => void = () => {};
  onSaveImage: () => void = () => {};
  /** Open the class picker: the portrait, and the empty header before a class is chosen. */
  onChooseClass: () => void = () => {};
  private catalog: Catalog | null = null;
  private tab: Tab = 'gear';
  private picking: Picking | null = null;
  private selected: Selected | null = null;
  private weaponSet: 'I' | 'II' = 'I';
  private query = '';
  private gemFilter: 'all' | 'a' | 'p' = 'all';
  /** gem colour narrowing both gem lists: by the attribute a gem wants */
  private gemColour: 'all' | 'r' | 'g' | 'b' = 'all';
  /** Set while an edit comes from a field being typed in, so the window does not redraw under the cursor. */
  private typing = false;
  private portrait = '';
  private portraitFor = '';
  /** Depth effects on what is drawn now; released on every redraw. */
  private fx: Depth[] = [];
  /** Which item the showcase last brought up, so only a new one turns in. */
  private shown = '';
  private window = h('section', { class: 'lm', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Character loadout', tabindex: '-1' });
  private head = h('header', { class: 'lm-head' });
  private bar = h('div', { class: 'lm-bar' });
  private stage = h('div', { class: 'lm-stage' });
  private side = h('aside', { class: 'lm-side' });

  constructor(private ctx: Ctx) {
    const body = h('div', { class: 'lm-body' }, this.stage, this.side);
    this.window.append(this.head, this.bar, body);
    this.el = h('div', { class: 'lm-backdrop' }, this.window);
    ctx.root.append(this.el);
    this.swipeToClose();
    this.el.addEventListener('pointerdown', (e) => {
      if (e.target === this.el) this.toggle(false);
    });
    ctx.build.on((e) => {
      if (!this.isOpen) return;
      if (this.typing && e.type === 'loadout') return;
      this.render();
    });
    // keyword and skill links in gem and item text open the detail card, like anywhere else
    this.el.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('.kw[data-kw],.kw[data-skill]');
      if (!a) return;
      e.preventDefault();
      if (a.dataset.kw) ctx.inspect({ type: 'keyword', id: a.dataset.kw });
      else if (a.dataset.skill) ctx.inspect({ type: 'skill', name: a.dataset.skill });
    });
    // typing anywhere in here is for the fields, not the planner's shortcuts
    this.el.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA') return;
      e.stopPropagation();
      if (e.key === 'Escape') {
        if (this.picking) this.closePicker();
        else t.blur();
      }
    });
    this.el.addEventListener('focusout', () => (this.typing = false));
    // a modal: Tab past the last control comes back to the first, and Shift+Tab the other way
    trapTab(this.window, () => this.isOpen);
  }

  toggle(open = !this.isOpen) {
    if (open === this.isOpen) return;
    this.isOpen = open;
    this.ctx.root.classList.toggle('loadout-open', open);
    if (open) {
      this.el.classList.add('open');
      this.render(true);
      gsap.fromTo(this.el, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power2.out' });
      swingIn(this.window);
      this.window.focus({ preventScroll: true });
      if (!this.catalog)
        void Catalog.load().then((c) => {
          this.catalog = c;
          if (this.isOpen) this.render(true);
        });
    } else {
      this.picking = null;
      this.shown = '';
      hideItemTip();
      gsap.to(this.el, { opacity: 0, duration: 0.2, ease: 'power2.in', onComplete: () => !this.isOpen && this.el.classList.remove('open') });
    }
    this.onToggle(open);
  }

  /** Open on a tab. */
  show(tab: Tab) {
    this.tab = tab;
    this.picking = null;
    this.selected = null;
    if (!this.isOpen) this.toggle(true);
    else this.render(true);
  }

  /** Open on one piece of equipment, as the build sheet does when a slot in its doll is chosen. */
  openSlot(slot: SlotId) {
    this.tab = 'gear';
    this.picking = null;
    this.selected = { kind: 'slot', slot };
    if (slot === 'weaponB' || slot === 'offhandB') this.weaponSet = 'II';
    if (!this.isOpen) this.toggle(true);
    else this.render(true);
  }

  /**
   * Equip an item from its text: copied in the game (Ctrl+C over it) or in Path of Building.
   * It goes into `into` (or the slot whose list is open) when it fits there, else the first free
   * slot of its kind. True when the text was an item, whether or not it found a place.
   */
  async pasteItem(text: string, into?: SlotId | number): Promise<boolean> {
    const gem = parseGameGem(text);
    const parsed = gem ? null : parseItemText(text);
    if (!gem && !parsed) return false;
    const { build, model } = this.ctx;
    const say = (m: string) => (this.ctx.toast(m), true);
    if (!build.cls) return say('Choose a class first: equipment belongs to a character');
    const cat = this.catalog ?? (await Catalog.load());
    if (!cat) return say('The item list has not loaded yet: try again in a moment');
    this.catalog = cat;
    if (gem) return this.pasteGem(gem, cat);
    if (!parsed) return false;
    const found = new ItemIndex(cat).find(parsed);
    if (!found) return say(`“${parsed.name}” is not an item this planner knows`);
    const l = build.loadout;
    // A slot whose list is open is being filled on purpose: the item goes there. A slot that is
    // merely selected only breaks a tie, so two rings pasted in a row fill both ring slots.
    const want = into ?? (this.isOpen && this.picking?.kind === 'item' ? this.picking.slot : undefined);
    const near = this.isOpen ? (this.selected?.kind === 'slot' ? this.selected.slot : this.selected?.kind === 'jewel' ? this.selected.id : undefined) : undefined;
    let at: SlotId | number | undefined;
    if (found.family === 'jewel') {
      const sockets = [...build.allocated].filter((id) => model.nodes.get(id)?.kind === 'jewel');
      at = typeof want === 'number' && sockets.includes(want) ? want : (sockets.find((id) => !l.jewels[id]) ?? (typeof near === 'number' && sockets.includes(near) ? near : sockets[0]));
      if (at === undefined) return say('A jewel needs a socket: take a jewel socket on the tree first');
    } else {
      const fits = SLOTS.filter((s) => (s.families as readonly string[]).includes(found.family));
      // the two flask slots are told apart by what the flask holds
      const kind = found.cls === 'LifeFlask' ? 'flask1' : found.cls === 'ManaFlask' ? 'flask2' : '';
      const pool = kind ? fits.filter((s) => s.id === kind) : fits;
      at = typeof want === 'string' && pool.some((s) => s.id === want) ? want : (pool.find((s) => !l.gear[s.id]) ?? pool.find((s) => s.id === near) ?? pool[0])?.id;
      if (at === undefined) return say(`${found.label} has no slot in the loadout`);
    }
    const slot = at;
    this.edit((x) => {
      if (typeof slot === 'number') x.jewels[slot] = found.gear;
      else x.gear[slot] = found.gear;
    });
    // show it where it landed
    this.tab = 'gear';
    this.picking = null;
    this.selected = typeof slot === 'number' ? { kind: 'jewel', id: slot } : { kind: 'slot', slot };
    if (slot === 'weaponB' || slot === 'offhandB') this.weaponSet = 'II';
    else if (slot === 'weapon' || slot === 'offhand') this.weaponSet = 'I';
    if (!this.isOpen) this.toggle(true);
    else this.render(true);
    const where = typeof slot === 'number' ? 'jewel socket' : SLOTS.find((s) => s.id === slot)!.label.toLowerCase();
    const lines = found.gear.mods.length;
    this.ctx.toast(`Equipped ${parsed.name} · ${where}${lines ? `, ${lines} modifier${lines === 1 ? '' : 's'}` : ''}`, { label: 'Undo', run: () => build.undo() });
    if (found.asBase) setTimeout(() => this.ctx.toast(`${parsed.name} is not in this planner’s data: kept as ${found.label} with its modifiers`), 600);
    return true;
  }

  /** A gem copied in the game: a skill joins the board; a support links to the skill that is open, or the last one. */
  private pasteGem(text: GemText, cat: Catalog): boolean {
    const { build } = this.ctx;
    const say = (m: string) => (this.ctx.toast(m), true);
    const undo = { label: 'Undo', run: () => build.undo() };
    const g = gemByName(cat, text.name);
    if (!g) return say(`“${text.name}” is not a gem this planner knows`);
    const l = build.loadout;
    const show = (group: number) => {
      this.tab = 'skills';
      this.picking = null;
      this.selected = { kind: 'skill', group };
      if (!this.isOpen) this.toggle(true);
      else this.render(true);
    };
    if (g.t === 's') {
      const open = this.isOpen && (this.selected?.kind === 'skill' || this.selected?.kind === 'support') ? this.selected.group : this.isOpen && this.picking?.kind === 'support' ? this.picking.group : -1;
      const at = l.skills[open] ? open : l.skills.length - 1;
      const group = l.skills[at];
      if (!group) return say(`${g.n} is a support: add the skill it links to first`);
      const skill = gemName(group.gem, cat.gems.get(group.gem));
      if (group.supports.includes(g.id)) return say(`${g.n} is already linked to ${skill}`);
      if (group.supports.length >= MAX_SUPPORTS) return say(`${skill} already has ${MAX_SUPPORTS} supports`);
      this.edit((x) => x.skills[at].supports.push(g.id));
      show(at);
      this.ctx.toast(`Linked ${g.n} to ${skill}`, undo);
      return true;
    }
    // with the list open to change a skill, the pasted gem takes its place and keeps its supports
    const swap = this.isOpen && this.picking?.kind === 'gem' && l.skills[this.picking.group] ? this.picking.group : -1;
    if (swap >= 0) {
      const was = gemName(l.skills[swap].gem, cat.gems.get(l.skills[swap].gem));
      this.edit((x) => {
        x.skills[swap].gem = g.id;
        if (text.level && text.level <= MAX_GEM_LEVEL) x.skills[swap].lv = text.level;
        if (text.quality && text.quality <= MAX_QUALITY) x.skills[swap].q = text.quality;
      });
      show(swap);
      this.ctx.toast(`${was} changed to ${g.n}`, undo);
      return true;
    }
    if (l.skills.length >= MAX_SKILLS) return say(`The board is full: ${MAX_SKILLS} skills`);
    const at = l.skills.length;
    this.edit((x) => {
      const group: SkillGroup = { gem: g.id, supports: [] };
      if (text.level && text.level <= MAX_GEM_LEVEL) group.lv = text.level;
      if (text.quality && text.quality <= MAX_QUALITY) group.q = text.quality;
      x.skills.push(group);
    });
    show(at);
    this.ctx.toast(`Added ${g.n}${text.level ? ` · level ${text.level}` : ''}`, undo);
    return true;
  }

  /** The clipboard's item into a slot, for the "Paste from game" button. */
  private async pasteFromGame(into: SlotId | number) {
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return this.ctx.toast('The browser kept the clipboard to itself: paste into the search box instead (Ctrl or ⌘ + V)');
    }
    if (!(await this.pasteItem(text, into))) this.ctx.toast('No item on the clipboard: in the game, rest the pointer on an item and press Ctrl + C');
  }

  /** Escape steps back one level: picker, then selection, then the window itself. */
  escape() {
    if (this.picking) this.closePicker();
    else if (this.selected) this.select(null);
    else this.toggle(false);
  }

  // ------------------------------------------------------------------ edits

  private edit(change: Parameters<Ctx['build']['updateLoadout']>[0], merge = '', fromField = false) {
    this.typing = fromField;
    this.ctx.build.updateLoadout(change, merge);
  }

  private setLevel(n: number) {
    const level = Math.max(1, Math.min(MAX_LEVEL, Math.round(n) || 1));
    if (level === this.ctx.build.loadout.level) return;
    this.edit((l) => (l.level = level), 'level');
  }

  /** On a phone the details rise as a sheet: pulling it down from its top puts it away. */
  private swipeToClose() {
    const side = this.side;
    let y0 = 0;
    let t0 = 0;
    let dy = 0;
    let dragging = false;
    const phone = () => matchMedia('(max-width: 860px)').matches && this.window.classList.contains('has-detail');
    side.addEventListener(
      'touchstart',
      (e) => {
        if (!phone() || side.scrollTop > 0 || e.touches.length !== 1) return;
        y0 = e.touches[0].clientY;
        t0 = performance.now();
        dy = 0;
        dragging = true;
      },
      { passive: true },
    );
    side.addEventListener(
      'touchmove',
      (e) => {
        if (!dragging) return;
        dy = e.touches[0].clientY - y0;
        if (dy <= 0 || side.scrollTop > 0) {
          // scrolling the sheet's content, not pulling it down
          dragging = dy <= 0 ? dragging : false;
          side.style.transform = '';
          return;
        }
        e.preventDefault();
        side.style.transition = 'none';
        side.style.transform = `translateY(${dy}px)`;
      },
      { passive: false },
    );
    const end = () => {
      if (!dragging) return;
      dragging = false;
      side.style.transition = '';
      const fast = dy / Math.max(1, performance.now() - t0) > 0.6;
      if (dy > 110 || (fast && dy > 30)) {
        side.style.transform = '';
        this.select(null);
      } else side.style.transform = '';
    };
    side.addEventListener('touchend', end);
    side.addEventListener('touchcancel', end);
  }

  private select(s: Selected | null, picking: Picking | null = null) {
    this.selected = s;
    this.picking = picking;
    this.query = '';
    this.render();
    if (picking) this.side.querySelector<HTMLInputElement>('.lo-search')?.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ render

  private render(entering = false) {
    hideItemTip();
    this.fx.forEach((f) => f.dispose());
    this.fx = [];
    const { build } = this.ctx;
    const c = build.cls;
    const accent = themeFor(c?.name).accent;
    this.window.style.setProperty('--lm-accent', accent);
    this.renderHead();
    this.renderBar();

    const stageScroll = this.stage.scrollTop;
    const sideScroll = this.side.scrollTop;
    this.stage.replaceChildren(this.tab === 'gear' ? this.gearStage() : this.tab === 'skills' ? this.skillStage() : this.notesStage());
    this.side.replaceChildren(...(this.sideContent().filter(Boolean) as HTMLElement[]));
    this.stage.scrollTop = stageScroll;
    if (!this.picking) this.side.scrollTop = sideScroll;
    this.window.classList.toggle('has-detail', !!(this.selected || this.picking));
    this.window.dataset.tab = this.tab;

    // the portrait behind the doll, cut once per class and ascendancy
    const key = c ? `${c.name}:${build.asc?.artIndex ?? 0}` : '';
    if (key !== this.portraitFor) {
      this.portraitFor = key;
      this.portrait = '';
      if (c)
        void classThumb(c.name, build.asc?.artIndex ?? 0, 640).then((url) => {
          if (this.portraitFor !== key || !url) return;
          this.portrait = url;
          this.window.style.setProperty('--lm-art', `url(${url})`);
        });
      else this.window.style.removeProperty('--lm-art');
    }

    // equipped pieces have depth: they tip toward the pointer, and are dealt onto the doll as the
    // window opens (the empty places simply fade up around them)
    const worn = [...this.stage.querySelectorAll<HTMLElement>('.slot.full')];
    const dealt = worn.map((el) => depth(el, { max: 8, lift: 3, perspective: 700 }));
    this.fx.push(...dealt);
    if (entering && !still()) {
      const tiles = [...this.stage.querySelectorAll<HTMLElement>('.slot, .glink, .lm-add, .lm-jewel')];
      gsap.fromTo(tiles.filter((t) => !worn.includes(t)), { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out', stagger: 0.022, delay: 0.08 });
      dealt.forEach((f, i) => f.enter(0.16 + i * 0.07));
    }
  }

  private renderHead() {
    const { build } = this.ctx;
    const l = build.loadout;
    const c = build.cls;
    const name = h('input', { class: 'lm-name', type: 'text', maxlength: '60', spellcheck: 'false', placeholder: 'Name this build', value: l.name, 'aria-label': 'Build name' });
    name.addEventListener('input', () => this.edit((x) => (x.name = name.value.slice(0, 60)), 'name', true));
    const level = h('input', { class: 'lm-level-in', type: 'number', min: '1', max: String(MAX_LEVEL), value: String(l.level), 'aria-label': 'Character level' });
    level.addEventListener('change', () => this.setLevel(Number(level.value)));
    const total = build.pointsTotal();
    const used = build.pointsUsed();
    const left = total.main - used.main;
    const check = requirementCheck(build, this.catalog);
    const attr = (k: 'str' | 'dex' | 'int', label: string) =>
      h(
        'div',
        { class: 'lm-attr', '--c': `var(--${k})`, title: `${check.tree[k]} from class and tree, ${check.gear[k]} from gear` },
        h('span', null, label),
        h('b', null, check.have[k]),
        check.gear[k] ? h('small', null, `+${check.gear[k]}`) : null,
      );
    const pct = Math.max(0, Math.min(1, used.main / Math.max(1, total.main)));
    const choose = () => {
      this.toggle(false);
      this.onChooseClass();
    };
    const portrait = h('button', { class: `lm-portrait${c ? '' : ' empty'}`, title: c ? 'Change class or ascendancy' : 'Choose a class', 'aria-label': c ? 'Change class or ascendancy' : 'Choose a class', onclick: choose }, c ? null : h('i', null, '+'));
    if (this.portrait) portrait.style.backgroundImage = `url(${this.portrait})`;
    else if (c) void classThumb(c.name, build.asc?.artIndex ?? 0, 640).then((u) => u && (portrait.style.backgroundImage = `url(${u})`));
    this.head.replaceChildren(
      portrait,
      h(
        'div',
        { class: 'lm-id' },
        name,
        h('div', { class: 'lm-class' }, c ? h('b', null, c.name) : h('button', { class: 'lm-choose', onclick: choose }, 'Choose a class to begin'), build.asc ? h('span', null, build.asc.name) : null),
      ),
      h(
        'div',
        { class: 'lm-level' },
        h('span', null, 'Level'),
        h('div', { class: 'lm-stepper' }, h('button', { 'aria-label': 'One level lower', onclick: () => this.setLevel(l.level - 1) }, '−'), level, h('button', { 'aria-label': 'One level higher', onclick: () => this.setLevel(l.level + 1) }, '+')),
      ),
      h(
        'div',
        { class: `lm-budget${left < 0 ? ' over' : ''}`, title: left < 0 ? `${-left} more than level ${l.level} allows` : `${left} still to spend` },
        h('div', null, h('b', null, used.main), h('span', null, ` / ${total.main} passives`)),
        h('i', { '--p': String(pct) }),
        h('small', null, left < 0 ? `${-left} over` : left ? `${left} to spend` : 'all spent'),
      ),
      h('div', { class: 'lm-attrs' }, attr('str', 'Str'), attr('dex', 'Dex'), attr('int', 'Int')),
      h('button', { class: 'lm-close', 'aria-label': 'Close the loadout', title: 'Close  Esc', onclick: () => this.toggle(false) }, svg(ICONS.close)),
    );
  }

  private renderBar() {
    const l = this.ctx.build.loadout;
    const gearCount = Object.keys(l.gear).length + Object.keys(l.jewels).length;
    const tab = (id: Tab, label: string, count?: number) =>
      h(
        'button',
        { class: `lm-tab${this.tab === id ? ' on' : ''}`, role: 'tab', 'aria-selected': String(this.tab === id), onclick: () => ((this.tab = id), (this.picking = null), (this.selected = null), this.render(true)) },
        label,
        count ? h('small', null, count) : null,
      );
    this.bar.replaceChildren(
      h('div', { class: 'lm-tabs', role: 'tablist' }, tab('gear', 'Equipment', gearCount), tab('skills', 'Skills', l.skills.length), tab('notes', 'Notes')),
      h(
        'div',
        { class: 'lm-actions' },
        h('button', { class: 'lm-act', title: 'Copy the build as Markdown with its link', onclick: () => this.onCopyText() }, svg(ICONS.text), h('span', null, 'Copy text')),
        h('button', { class: 'lm-act', title: 'Save a picture of the build', onclick: () => this.onSaveImage() }, svg(ICONS.image), h('span', null, 'Image')),
        h('button', { class: 'lm-act primary', onclick: () => this.onShare() }, svg(ICONS.link), h('span', null, 'Share build')),
      ),
    );
  }

  // ------------------------------------------------------------------ equipment

  private gearStage(): HTMLElement {
    const { build } = this.ctx;
    const l = build.loadout;
    const sel = this.selected;
    const doll = paperDoll({
      build,
      cat: this.catalog,
      selected: sel?.kind === 'slot' ? sel.slot : null,
      weaponSet: this.weaponSet,
      onSet: (s) => ((this.weaponSet = s), this.render()),
      onSlot: (slot, filled) => (filled ? this.select({ kind: 'slot', slot }) : this.select({ kind: 'slot', slot }, { kind: 'item', slot, tab: 'unique' })),
    });

    // jewels in the sockets the tree takes
    const { model } = this.ctx;
    const sockets = [...build.allocated].map((id) => model.nodes.get(id)!).filter((n) => n.kind === 'jewel');
    const jewels = h(
      'div',
      { class: 'lm-jewels' },
      h('div', { class: 'lm-label' }, 'Jewel sockets', h('small', null, sockets.length ? `${sockets.filter((n) => l.jewels[n.id]).length} of ${sockets.length} filled` : 'none taken on the tree')),
      h(
        'div',
        { class: 'lm-jewel-row' },
        sockets.map((n, i) => {
          const it = l.jewels[n.id];
          const item = it && this.catalog ? this.catalog.item(it.kind, it.id) : undefined;
          const on = sel?.kind === 'jewel' && sel.id === n.id;
          return h(
            'button',
            {
              class: `lm-jewel${it ? ' full' : ''}${it?.kind === 'unique' ? ' unique' : ''}${on ? ' on' : ''}`,
              title: item?.n ?? `Socket ${i + 1}: empty`,
              'aria-label': `Jewel socket ${i + 1}: ${item?.n ?? 'empty'}`,
              onclick: () => (it ? this.select({ kind: 'jewel', id: n.id }) : this.select({ kind: 'jewel', id: n.id }, { kind: 'item', slot: n.id, tab: 'unique' })),
            },
            it ? itemImage(item?.i ?? '', 'slot-img') : h('i', null, '+'),
          );
        }),
        sockets.length ? null : h('p', { class: 'lm-hint' }, 'Take a jewel socket on the tree and it appears here.'),
      ),
    );
    return h('div', { class: 'lm-gear' }, h('div', { class: 'doll-wrap' }, doll), jewels);
  }

  // ------------------------------------------------------------------ skills

  private skillStage(): HTMLElement {
    const l = this.ctx.build.loadout;
    const cat = this.catalog;
    const wrap = h('div', { class: 'lm-skills' });
    const groups = l.skills.map((s, gi) => ({ s, gi, g: cat?.gems.get(s.gem) }));
    const active = groups.filter((x) => x.g?.t !== 'p');
    const spirit = groups.filter((x) => x.g?.t === 'p');
    const section = (title: string, sub: string, items: typeof groups) =>
      items.length ? h('div', { class: 'lm-sgroup' }, h('div', { class: 'lm-label' }, title, h('small', null, sub)), ...items.map((x) => this.gemLink(x.s, x.gi, x.g))) : null;
    wrap.append(...[section('Skills', `${active.length}`, active), section('Spirit', 'persistent buffs and auras', spirit)].filter(Boolean) as HTMLElement[]);
    if (l.skills.length < MAX_SKILLS) {
      wrap.append(h('button', { class: 'lm-add', onclick: () => this.select(null, { kind: 'gem', group: l.skills.length }) }, h('i', null, '+'), h('span', null, h('b', null, 'Add a skill gem'), h('small', null, l.skills.length ? `${MAX_SKILLS - l.skills.length} more can be added` : 'Add the gems this build uses, then link supports into each one'))));
    }
    return wrap;
  }

  /** One skill: its gem, then the support sockets linked off it. */
  private gemLink(s: SkillGroup, gi: number, g: Gem | undefined): HTMLElement {
    const cat = this.catalog;
    const sel = this.selected;
    const on = (sel?.kind === 'skill' || sel?.kind === 'support') && sel.group === gi;
    const sockets: HTMLElement[] = [];
    for (let i = 0; i < MAX_SUPPORTS; i++) {
      const id = s.supports[i];
      const sg = id ? cat?.gems.get(id) : undefined;
      const sOn = sel?.kind === 'support' && sel.group === gi && sel.index === i;
      if (id) {
        sockets.push(
          h(
            'button',
            { class: `sock full${sOn ? ' on' : ''}`, '--c': sg ? GEM_COLOUR[sg.c] : 'var(--line-strong)', title: gemName(id, sg), 'aria-label': `${gemName(id, sg)}: details`, onclick: () => this.select({ kind: 'support', group: gi, index: i }) },
            gemArt(sg, id, 'sock-art'),
          ),
        );
        gemTip(sockets[sockets.length - 1], sg);
      } else {
        sockets.push(h('button', { class: 'sock', 'aria-label': 'Link a support gem', title: 'Link a support gem', onclick: () => this.select({ kind: 'skill', group: gi }, { kind: 'support', group: gi, index: s.supports.length }) }, h('i', null, '+')));
        break; // one empty socket at a time keeps the row short
      }
    }
    return h(
      'div',
      { class: `glink${on ? ' on' : ''}`, 'data-gi': String(gi), '--c': g ? GEM_COLOUR[g.c] : 'var(--line-strong)' },
      (() => {
        const b = h(
          'button',
          { class: 'glink-gem', 'aria-label': `${gemName(s.gem, g)}: details`, onclick: () => this.select({ kind: 'skill', group: gi }) },
          gemArt(g, s.gem, 'big-gem'),
          gemBadge(s),
        );
        gemTip(b, g, gemGrade(s));
        return b;
      })(),
      h(
        'div',
        { class: 'glink-body' },
        h('button', { class: 'glink-name', onclick: () => this.select({ kind: 'skill', group: gi }) }, h('b', null, gemName(s.gem, g)), h('small', null, this.linkLine(s, g))),
        h('div', { class: 'glink-chain', '--n': String(sockets.length) }, ...sockets),
      ),
    );
  }

  private linkLine(s: SkillGroup, g: Gem | undefined): string {
    return [gemGrade(s), ...(g ? g.tags.slice(0, 4).map(TAG_LABEL) : [])].filter(Boolean).join(' · ');
  }

  // ------------------------------------------------------------------ notes

  private notesStage(): HTMLElement {
    const notes = h('textarea', { class: 'lm-notes', placeholder: 'How the build plays, what to level with, what to buy first…', spellcheck: 'true', maxlength: '4000', 'aria-label': 'Build notes' });
    notes.value = this.ctx.build.loadout.notes;
    // notes ride inside the share link, so say how long they make it
    const meter = h('div', { class: 'lm-notes-meter', 'aria-live': 'polite' });
    const measure = () => {
      const link = `${location.origin}${location.pathname}#${this.ctx.build.encode()}`.length;
      const long = link > 2000;
      meter.classList.toggle('long', long);
      meter.replaceChildren(
        h('span', null, `${notes.value.length.toLocaleString()} / 4,000 characters`),
        h('span', null, long ? `Share link ${link.toLocaleString()} characters: some chat apps cut links this long` : `Share link ${link.toLocaleString()} characters`),
      );
    };
    notes.addEventListener('input', () => {
      this.edit((x) => (x.notes = notes.value.slice(0, 4000)), 'notes', true);
      measure();
    });
    measure();
    return h('div', { class: 'lm-notes-wrap' }, h('div', { class: 'lm-label' }, 'The whole build', h('small', null, 'travels with the share link')), notes, meter);
  }

  // ------------------------------------------------------------------ side panel

  private sideContent(): (HTMLElement | null)[] {
    const close = h('button', { class: 'lm-side-close', 'aria-label': 'Close the details', onclick: () => this.select(null) }, svg(ICONS.close));
    if (this.picking) return [this.renderPicker(this.picking)];
    const s = this.selected;
    if (s?.kind === 'slot') return [close, this.itemCard(this.ctx.build.loadout.gear[s.slot], SLOTS.find((x) => x.id === s.slot)!.label, s)];
    if (s?.kind === 'jewel') return [close, this.itemCard(this.ctx.build.loadout.jewels[s.id], 'Jewel', s)];
    if (s?.kind === 'skill') return [close, this.medal(this.gemCard(s.group), `gem:${s.group}`)];
    if (s?.kind === 'support') return [close, this.medal(this.supportCard(s.group, s.index), `sup:${s.group}:${s.index}`)];
    if (this.tab === 'gear') return [this.gearOverview()];
    if (this.tab === 'skills') return [this.skillOverview()];
    return [this.stageNotes()];
  }

  private gearOverview(): HTMLElement {
    const { build } = this.ctx;
    const l = build.loadout;
    const check = requirementCheck(build, this.catalog);
    const filled = SLOTS.filter((s) => l.gear[s.id]).length;
    const big = (k: 'str' | 'dex' | 'int', label: string) =>
      h('div', { class: 'ov-attr', '--c': `var(--${k})` }, h('b', null, check.have[k]), h('span', null, label), h('small', null, `${check.tree[k]} tree${check.gear[k] ? ` · ${check.gear[k]} gear` : ''}`));
    return h(
      'div',
      { class: 'lm-overview' },
      h('div', { class: 'lm-label' }, 'Attributes', h('small', null, 'class, tree and gear')),
      h('div', { class: 'ov-attrs' }, big('str', 'Strength'), big('dex', 'Dexterity'), big('int', 'Intelligence')),
      h('div', { class: 'lm-label' }, 'Equipment', h('small', null, `${filled} of ${SLOTS.length} slots`)),
      check.short.length
        ? h(
            'div',
            { class: 'ov-warn' },
            check.short.map((x) =>
              h(
                'button',
                { onclick: () => this.select({ kind: 'slot', slot: x.slot }) },
                h('b', null, l.gear[x.slot] && this.catalog?.item(l.gear[x.slot]!.kind, l.gear[x.slot]!.id)?.n),
                h('span', null, `needs ${x.needs.join(', ')}`),
              ),
            ),
          )
        : h('p', { class: 'lm-hint' }, filled ? 'Everything equipped can be worn at this level.' : 'Choose a slot to equip a unique or a base type, or copy an item in the game (Ctrl + C over it) and paste it here: it lands in its slot with its modifiers.'),
      this.treePicks(),
    );
  }

  /** The tree's defining picks, each one a way back to its node. */
  private treePicks(): HTMLElement | null {
    const { build, model, view } = this.ctx;
    const picks = [...build.allocated]
      .map((id) => model.nodes.get(id)!)
      .filter((n) => n.kind === 'keystone' || (n.ascendancy && n.kind === 'notable'))
      .sort((a, b) => Number(b.kind === 'keystone') - Number(a.kind === 'keystone') || build.view(a).name.localeCompare(build.view(b).name));
    if (!picks.length) return null;
    return h(
      'div',
      { class: 'ov-block ov-tree' },
      h('div', { class: 'lm-label' }, 'On the tree', h('small', null, 'keystones and ascendancy')),
      h(
        'div',
        { class: 'sh-picks' },
        picks.map((n) =>
          h(
            'button',
            {
              class: `sh-pick ${n.kind}${n.ascendancy ? ' asc' : ''}`,
              title: 'Show on the tree',
              onclick: () => {
                this.toggle(false);
                view.flyToNode(n, Math.max(view.camera.zoom, 0.6));
                this.ctx.inspect({ type: 'node', node: n });
              },
            },
            skillIcon(build.view(n).icon, n.kind, 22),
            build.view(n).name,
          ),
        ),
      ),
    );
  }

  private skillOverview(): HTMLElement {
    const l = this.ctx.build.loadout;
    const cat = this.catalog;
    const supports = l.skills.reduce((n, s) => n + s.supports.length, 0);
    const colours = { r: 0, g: 0, b: 0, w: 0 };
    for (const s of l.skills) {
      for (const id of [s.gem, ...s.supports]) {
        const g = cat?.gems.get(id);
        if (g) colours[g.c]++;
      }
    }
    const all = colours.r + colours.g + colours.b + colours.w || 1;
    return h(
      'div',
      { class: 'lm-overview' },
      h('div', { class: 'lm-label' }, 'Gems', h('small', null, `${l.skills.length} skills · ${supports} supports`)),
      h(
        'div',
        { class: 'ov-colours', title: 'Gem colours: red for strength, green for dexterity, blue for intelligence' },
        (['r', 'g', 'b', 'w'] as const).map((k) => (colours[k] ? h('i', { style: `flex:${colours[k] / all};background:${GEM_COLOUR[k]}` }) : null)),
      ),
      h(
        'div',
        { class: 'ov-legend' },
        (
          [
            ['r', 'Strength'],
            ['g', 'Dexterity'],
            ['b', 'Intelligence'],
            ['w', 'Other'],
          ] as const
        ).map(([k, label]) => (colours[k] ? h('span', { '--c': GEM_COLOUR[k] }, h('i'), label, h('b', null, colours[k])) : null)),
      ),
      (() => {
        // what the skills share: the tags that turn up on more than one of them, and the rest
        const tags = new Map<string, number>();
        for (const s of l.skills) for (const t of cat?.gems.get(s.gem)?.tags ?? []) tags.set(t, (tags.get(t) ?? 0) + 1);
        const top = [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
        return top.length
          ? h(
              'div',
              { class: 'ov-block' },
              h('div', { class: 'lm-label' }, 'What the skills lean on'),
              h('div', { class: 'ov-tags' }, top.map(([t, n]) => h('span', { class: n > 1 ? 'shared' : '' }, TAG_LABEL(t), n > 1 ? h('b', null, `×${n}`) : null))),
            )
          : null;
      })(),
      l.skills.length
        ? h(
            'div',
            { class: 'ov-block' },
            h('div', { class: 'lm-label' }, 'Links', h('small', null, `${supports} of ${l.skills.length * MAX_SUPPORTS} sockets`)),
            h(
              'div',
              { class: 'ov-links' },
              l.skills.map((s, gi) => {
                const g = cat?.gems.get(s.gem);
                return h(
                  'button',
                  { class: 'ov-link', '--c': g ? GEM_COLOUR[g.c] : 'var(--line-strong)', onclick: () => this.select({ kind: 'skill', group: gi }) },
                  gemArt(g, s.gem, 'chip-art'),
                  h('span', null, gemName(s.gem, g)),
                  h('i', { class: 'ov-pips', 'aria-label': `${s.supports.length} of ${MAX_SUPPORTS} supports` }, Array.from({ length: MAX_SUPPORTS }, (_, k) => h('em', { class: k < s.supports.length ? 'on' : '' }))),
                );
              }),
            ),
          )
        : null,
      h('p', { class: 'lm-hint' }, l.skills.length ? 'Choose a gem to read it, set its level and quality, or change its supports.' : 'Add a skill gem to begin, or copy a gem in the game (Ctrl + C over it) and paste it here. Supports suggested for each skill are listed first.'),
    );
  }

  private stageNotes(): HTMLElement {
    const l = this.ctx.build.loadout;
    const st = l.stages[l.stage];
    if (!st) return h('div', { class: 'lm-overview' }, h('div', { class: 'lm-label' }, 'Stages'), h('p', { class: 'lm-hint' }, 'Plan the build in stages (along the bottom of the tree) and each stage gets its own notes here.'));
    const i = l.stage;
    const sn = h('textarea', { class: 'lm-notes small', placeholder: 'What changes here: skills to swap in, gear to look for, what to respec…', spellcheck: 'true', maxlength: '1500', 'aria-label': `Notes for ${st.name}` });
    sn.value = st.notes;
    sn.addEventListener('input', () => this.edit((x) => x.stages[i] && (x.stages[i].notes = sn.value.slice(0, 1500)), `stage-notes:${i}`, true));
    return h('div', { class: 'lm-overview' }, h('div', { class: 'lm-label' }, `This stage · ${st.name}`, h('small', null, `level ${l.level}`)), sn);
  }

  /** An item as the game shows it: name and base, properties, requirements, then its modifiers. */
  /**
   * A gem's medallion turns like a coin toward the pointer, and swings round to face the reader
   * when a different gem is brought up.
   */
  private medal(card: HTMLElement, key: string): HTMLElement {
    const coin = card.querySelector<HTMLElement>('.gc-art');
    const head = card.querySelector<HTMLElement>('.gc-head');
    if (!coin || !head) return card;
    const fx = depth(coin, { host: head, max: 24, lift: 2, perspective: 360 });
    this.fx.push(fx);
    if (key !== this.shown) fx.enter(0.04, 'turn');
    this.shown = key;
    return card;
  }

  /**
   * The item on show: it stands off a lit plinth and turns toward the pointer, and swings round
   * to face the reader when a different item is brought up (not on every redraw of the same one).
   */
  private showcase(img: HTMLElement | null, key: string): HTMLElement {
    const obj = h('div', { class: 'ic-obj' }, img);
    const box = h('div', { class: 'ic-art' }, h('i', { class: 'ic-rays', 'aria-hidden': 'true' }), h('i', { class: 'ic-floor', 'aria-hidden': 'true' }), obj);
    if (!img) return box;
    const fx = depth(obj, { host: box, max: 17, lift: 5, perspective: 620 });
    this.fx.push(fx);
    if (key !== this.shown) fx.enter(0.04, 'turn');
    this.shown = key;
    return box;
  }

  private itemCard(it: GearItem | undefined, slotLabel: string, s: Selected): HTMLElement {
    const { build } = this.ctx;
    const cat = this.catalog;
    if (!it) return h('div', { class: 'lm-empty' }, 'Empty');
    const item = cat?.item(it.kind, it.id);
    const u = it.kind === 'unique' ? (item as UniqueItem | undefined) : undefined;
    const b = it.kind === 'base' ? (item as BaseItem | undefined) : undefined;
    const target: SlotId | number = s.kind === 'slot' ? s.slot : s.kind === 'jewel' ? s.id : 'helmet';
    const check = requirementCheck(build, cat);
    const short = s.kind === 'slot' ? check.short.find((x) => x.slot === s.slot) : undefined;
    const lv = item?.lv;
    const rq = item?.rq;
    const reqs: HTMLElement[] = [];
    if (lv) reqs.push(h('span', { class: build.loadout.level < lv ? 'bad' : '' }, `Level ${lv}`));
    if (rq) {
      (['Str', 'Dex', 'Int'] as const).forEach((k, i) => {
        if (!rq[i]) return;
        const have = check.have[(['str', 'dex', 'int'] as const)[i]];
        reqs.push(h('span', { class: have < rq[i] ? 'bad' : '' }, `${rq[i]} ${k}`));
      });
    }
    const mods = h('textarea', {
      class: 'ic-mods',
      rows: String(Math.max(2, Math.min(8, it.mods.length + 1))),
      placeholder: u ? 'Rolled values or notes (optional)' : 'Modifiers, one per line',
      spellcheck: 'false',
      'aria-label': `${slotLabel} modifiers`,
    });
    mods.value = it.mods.join('\n');
    mods.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text') ?? '';
      if (!looksLikeItem(text)) return;
      e.preventDefault();
      void this.pasteItem(text, target);
    });
    mods.addEventListener('input', () => {
      mods.rows = Math.max(2, Math.min(8, mods.value.split('\n').length));
      this.edit((x) => {
        const g = typeof target === 'number' ? x.jewels[target] : x.gear[target];
        if (g) g.mods = mods.value.split('\n').map((m) => m.slice(0, 200)).slice(0, 12).filter((m, i, all) => m.trim() || i < all.length - 1);
      }, `mods:${target}`, true);
    });
    const empty = () => {
      this.edit((x) => {
        if (typeof target === 'number') delete x.jewels[target];
        else delete x.gear[target];
      });
      this.select(null);
    };
    const props = itemPropList(b);
    return h(
      'div',
      { class: `icard${u ? ' unique' : ''}` },
      h('div', { class: 'ic-head' }, h('b', null, itemName(it, item)), u?.b ? h('span', null, u.b) : h('span', null, item?.c ?? slotLabel)),
      this.showcase(itemImage(item?.i ?? '', 'ic-img'), `${target}:${it.kind}:${it.id}`),
      h(
        'div',
        { class: 'ic-body' },
        item || !this.catalog ? null : h('p', { class: 'lm-hint' }, `This item is not in the current game data (“${it.id}”): it may have been renamed or removed since the link was made. Its modifiers are kept; choose Change to pick its replacement.`),
        props.length ? h('div', { class: 'ic-props' }, props.map((p) => h('span', null, p))) : null,
        reqs.length ? h('div', { class: 'ic-req' }, 'Requires ', ...reqs.flatMap((r, i) => (i ? [', ', r] : [r]))) : null,
        short ? h('p', { class: 'ic-short' }, `Can’t be worn yet: needs ${short.needs.join(', ')}`) : null,
        u?.im?.length ? h('ul', { class: 'ic-mod implicit' }, u.im.map((line) => h('li', null, markup(line, this.ctx.codex)))) : null,
        u?.m?.length ? h('ul', { class: 'ic-mod' }, u.m.map((line) => h('li', null, markup(line, this.ctx.codex)))) : null,
        h('label', { class: 'ic-yours' }, h('span', null, u ? 'Your rolls' : 'Modifiers'), mods),
      ),
      h(
        'div',
        { class: 'ic-actions' },
        h('button', { class: 'lm-btn', onclick: () => this.select(s, { kind: 'item', slot: target, tab: it.kind }) }, svg(ICONS.swap), 'Change'),
        typeof target === 'number'
          ? null
          : h(
              'button',
              {
                class: 'lm-btn',
                title: 'A link to the whole build that opens on this item',
                onclick: () => {
                  const url = `${location.origin}${location.pathname}#${this.ctx.build.encode()}&i=${target}`;
                  void navigator.clipboard.writeText(url).then(
                    () => this.ctx.toast('Link to this item copied'),
                    () => this.ctx.toast('Couldn’t copy the link'),
                  );
                },
              },
              svg(ICONS.link),
              'Link',
            ),
        s.kind === 'jewel' ? h('button', { class: 'lm-btn', onclick: () => this.flyToSocket(s.id) }, svg(ICONS.home), 'On the tree') : null,
        h('button', { class: 'lm-btn danger', onclick: empty }, svg(ICONS.close), 'Unequip'),
      ),
    );
  }

  private flyToSocket(id: number) {
    const { view, model } = this.ctx;
    const n = model.nodes.get(id);
    if (!n) return;
    this.toggle(false);
    view.flyToNode(n, Math.max(view.camera.zoom, 0.5));
    this.ctx.inspect({ type: 'node', node: n });
  }

  /** A skill gem in full: what it does, its numbers, its level and quality, and its supports. */
  private gemCard(gi: number): HTMLElement {
    const { codex } = this.ctx;
    const cat = this.catalog;
    const s = this.ctx.build.loadout.skills[gi];
    if (!s) return h('div');
    const g = cat?.gems.get(s.gem);
    const rec = (g?.r ?? []).filter((id) => !s.supports.includes(id) && cat?.gems.get(id)).slice(0, 8);
    return h(
      'div',
      { class: 'gcard', '--c': g ? GEM_COLOUR[g.c] : 'var(--line-strong)' },
      h('div', { class: 'gc-head' }, gemArt(g, s.gem, 'gc-art'), h('div', null, h('small', null, g?.t === 'p' ? 'Spirit gem' : 'Skill gem'), h('b', null, gemName(s.gem, g)), g ? h('div', { class: 'gc-tags' }, g.tags.slice(0, 6).map((t) => h('span', null, TAG_LABEL(t)))) : null)),
      this.gradeRow(gi),
      g?.d ? h('p', { class: 'gc-desc' }, markup(g.d, codex, { numbers: false })) : null,
      g?.s.length ? h('ul', { class: 'gc-stats' }, g.s.map((line) => h('li', null, markup(line, codex)))) : null,
      g && !g.d && !g.s.length ? h('p', { class: 'lm-hint' }, 'The game’s data has no description for this gem yet.') : null,
      g || !this.catalog ? null : h('p', { class: 'lm-hint' }, 'This gem is not in the current game data: it may have been renamed or removed since the link was made. Replace it, or remove it.'),
      h('div', { class: 'lm-label' }, 'Supports', h('small', null, `${s.supports.length} of ${MAX_SUPPORTS} linked`)),
      h(
        'div',
        { class: 'gc-sups' },
        s.supports.map((id, i) => {
          const sg = cat?.gems.get(id);
          return h(
            'div',
            { class: 'gc-sup', '--c': sg ? GEM_COLOUR[sg.c] : 'var(--line-strong)' },
            h('button', { class: 'gc-sup-main', onclick: () => this.select({ kind: 'support', group: gi, index: i }) }, gemArt(sg, id, 'sup-art'), h('span', null, h('b', null, gemName(id, sg)), sg?.d ? h('small', null, plain(sg.d)) : null)),
            h('button', { class: 'cx-btn', 'aria-label': `Unlink ${gemName(id, sg)}`, title: 'Unlink', onclick: () => this.edit((x) => x.skills[gi]?.supports.splice(i, 1)) }, svg(ICONS.close)),
          );
        }),
        s.supports.length < MAX_SUPPORTS ? h('button', { class: 'gc-link', onclick: () => this.select({ kind: 'skill', group: gi }, { kind: 'support', group: gi, index: s.supports.length }) }, h('i', null, '+'), 'Link a support') : null,
      ),
      rec.length && s.supports.length < MAX_SUPPORTS
        ? h(
            'div',
            { class: 'gc-rec' },
            h('div', { class: 'lm-label' }, 'Suggested', h('small', null, 'tap to link')),
            h(
              'div',
              { class: 'gc-chips' },
              rec.map((id) => {
                const sg = cat!.gems.get(id)!;
                return h('button', { class: 'gc-chip', '--c': GEM_COLOUR[sg.c], title: plain(sg.d), onclick: () => this.edit((x) => x.skills[gi] && x.skills[gi].supports.length < MAX_SUPPORTS && x.skills[gi].supports.push(id)) }, gemArt(sg, id, 'chip-art'), sg.n);
              }),
            ),
          )
        : null,
      h(
        'div',
        { class: 'ic-actions' },
        h('button', { class: 'lm-btn', onclick: () => this.select({ kind: 'skill', group: gi }, { kind: 'gem', group: gi }) }, svg(ICONS.swap), 'Change gem'),
        gi > 0 ? h('button', { class: 'lm-btn', onclick: () => (this.edit((x) => x.skills.splice(gi - 1, 0, ...x.skills.splice(gi, 1))), this.select({ kind: 'skill', group: gi - 1 })) }, svg(ICONS.up), 'Move up') : null,
        gi < this.ctx.build.loadout.skills.length - 1
          ? h('button', { class: 'lm-btn', onclick: () => (this.edit((x) => x.skills.splice(gi + 1, 0, ...x.skills.splice(gi, 1))), this.select({ kind: 'skill', group: gi + 1 })) }, svg(ICONS.down), 'Move down')
          : null,
        h('button', { class: 'lm-btn danger', onclick: () => this.removeSkill(gi) }, svg(ICONS.close), 'Remove'),
      ),
    );
  }

  private supportCard(gi: number, index: number): HTMLElement {
    const cat = this.catalog;
    const s = this.ctx.build.loadout.skills[gi];
    const id = s?.supports[index];
    if (!s || !id) return h('div');
    const sg = cat?.gems.get(id);
    const parent = cat?.gems.get(s.gem);
    return h(
      'div',
      { class: 'gcard', '--c': sg ? GEM_COLOUR[sg.c] : 'var(--line-strong)' },
      h('div', { class: 'gc-head' }, gemArt(sg, id, 'gc-art'), h('div', null, h('small', null, `Support · linked to ${gemName(s.gem, parent)}`), h('b', null, gemName(id, sg)), sg ? h('div', { class: 'gc-tags' }, sg.tags.slice(0, 6).map((t) => h('span', null, TAG_LABEL(t)))) : null)),
      sg?.d ? h('p', { class: 'gc-desc' }, markup(sg.d, this.ctx.codex, { numbers: false })) : null,
      sg?.s.length ? h('ul', { class: 'gc-stats' }, sg.s.map((line) => h('li', null, markup(line, this.ctx.codex)))) : null,
      sg && !sg.d && !sg.s.length ? h('p', { class: 'lm-hint' }, 'The game’s data has no description for this gem yet.') : null,
      sg || !this.catalog ? null : h('p', { class: 'lm-hint' }, 'This gem is not in the current game data: it may have been renamed or removed since the link was made. Replace it, or remove it.'),
      h(
        'div',
        { class: 'ic-actions' },
        h('button', { class: 'lm-btn', onclick: () => this.select({ kind: 'skill', group: gi }) }, svg(ICONS.back), parent?.n ?? 'Skill'),
        h('button', { class: 'lm-btn', onclick: () => this.select({ kind: 'support', group: gi, index }, { kind: 'support', group: gi, index }) }, svg(ICONS.swap), 'Change'),
        h('button', { class: 'lm-btn danger', onclick: () => (this.edit((x) => x.skills[gi]?.supports.splice(index, 1)), this.select({ kind: 'skill', group: gi })) }, svg(ICONS.close), 'Unlink'),
      ),
    );
  }

  /** Gem level and quality: blank means the planner leaves it unstated. */
  private gradeRow(gi: number): HTMLElement {
    const s = this.ctx.build.loadout.skills[gi];
    const field = (key: 'lv' | 'q', label: string, max: number, suffix: string) => {
      const input = h('input', { type: 'number', min: '0', max: String(max), placeholder: '–', value: s[key] ? String(s[key]) : '', 'aria-label': label });
      input.addEventListener('input', () => {
        const v = Math.max(0, Math.min(max, Math.round(Number(input.value) || 0)));
        this.edit((x) => {
          const sk = x.skills[gi];
          if (!sk) return;
          if (v) sk[key] = v;
          else delete sk[key];
        }, `grade:${gi}:${key}`, true);
        const sk = this.ctx.build.loadout.skills[gi];
        const line = this.stage.querySelector(`.glink[data-gi="${gi}"] .glink-name small`);
        if (sk && line) line.textContent = this.linkLine(sk, this.catalog?.gems.get(sk.gem));
        const gem = this.stage.querySelector(`.glink[data-gi="${gi}"] .glink-gem`);
        if (sk && gem) {
          gem.querySelector('.gem-badge')?.remove();
          const badge = gemBadge(sk);
          if (badge) gem.append(badge);
        }
      });
      return h('label', { class: 'lo-grade-f' }, h('span', null, label), input, suffix ? h('i', null, suffix) : null);
    };
    return h('div', { class: 'lo-grade' }, field('lv', 'Gem level', MAX_GEM_LEVEL, ''), field('q', 'Quality', MAX_QUALITY, '%'));
  }

  private removeSkill(gi: number) {
    const { build } = this.ctx;
    const name = this.catalog?.gems.get(build.loadout.skills[gi].gem)?.n ?? 'Skill';
    this.selected = null;
    this.picking = null;
    this.edit((x) => x.skills.splice(gi, 1));
    this.ctx.toast(`${name} removed`, { label: 'Undo', run: () => build.undo() });
  }

  // ------------------------------------------------------------------ pickers

  private closePicker() {
    this.picking = null;
    this.render();
  }

  private renderPicker(p: Picking): HTMLElement {
    const cat = this.catalog;
    const l = this.ctx.build.loadout;
    const title =
      p.kind === 'gem'
        ? p.group < l.skills.length
          ? 'Change skill gem'
          : 'Add a skill gem'
        : p.kind === 'support'
          ? `Support for ${cat?.gems.get(l.skills[p.group]?.gem)?.n ?? 'this skill'}`
          : typeof p.slot === 'number'
            ? 'Jewel socket'
            : `${SLOTS.find((s) => s.id === p.slot)!.label}`;
    const input = h('input', { class: 'lo-search', type: 'search', placeholder: p.kind === 'item' ? 'Search names, bases, modifiers' : 'Search names, tags, text', value: this.query, 'aria-label': 'Search' });
    // an item or a gem copied in the game, pasted where the search is, is the thing itself
    input.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text') ?? '';
      if (!looksLikeItem(text)) return;
      e.preventDefault();
      void this.pasteItem(text, p.kind === 'item' ? p.slot : undefined);
    });
    const list = h('div', { class: 'lo-list', role: 'listbox' });
    const chips = h('div', { class: 'lo-chips' });
    const fill = () => {
      const q = this.query.trim().toLowerCase();
      list.replaceChildren(...(cat ? this.pickerRows(p, q, cat) : [h('div', { class: 'lm-empty' }, 'Loading gems and items…')]));
    };
    input.addEventListener('input', () => {
      this.query = input.value;
      fill();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') list.querySelector<HTMLButtonElement>('.lo-pick:not(:disabled)')?.click();
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        list.querySelector<HTMLButtonElement>('.lo-pick')?.focus();
      }
    });
    list.addEventListener('keydown', (e) => {
      const cur = document.activeElement as HTMLElement;
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const all = [...list.querySelectorAll<HTMLButtonElement>('.lo-pick')];
      const i = all.indexOf(cur as HTMLButtonElement);
      if (e.key === 'ArrowUp' && i <= 0) input.focus();
      else all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    });
    if (p.kind === 'gem') {
      for (const [id, label] of [['all', 'All'], ['a', 'Skills'], ['p', 'Spirit']] as const) {
        chips.append(h('button', { class: `lo-chip${this.gemFilter === id ? ' on' : ''}`, onclick: () => ((this.gemFilter = id), this.render()) }, label));
      }
    }
    if (p.kind === 'gem' || p.kind === 'support') {
      const dots = h('span', { class: 'lo-dots', role: 'group', 'aria-label': 'Gem colour' });
      for (const [id, label] of [
        ['r', 'Strength gems'],
        ['g', 'Dexterity gems'],
        ['b', 'Intelligence gems'],
      ] as const) {
        const on = this.gemColour === id;
        dots.append(
          h('button', {
            class: `lo-dot${on ? ' on' : ''}`,
            '--c': GEM_COLOUR[id],
            title: label,
            'aria-label': label,
            'aria-pressed': String(on),
            onclick: () => {
              this.gemColour = on ? 'all' : id;
              this.render();
              this.side.querySelector<HTMLElement>(`.lo-dot[aria-label="${label}"]`)?.focus();
            },
          }),
        );
      }
      chips.append(dots);
    } else if (p.kind === 'item') {
      for (const [id, label] of [['unique', 'Uniques'], ['base', 'Base types']] as const) {
        chips.append(h('button', { class: `lo-chip${p.tab === id ? ' on' : ''}`, onclick: () => ((p.tab = id), this.render()) }, label));
      }
    }
    fill();
    return h(
      'div',
      { class: 'lo-picker' },
      h('div', { class: 'lo-picker-head' }, h('button', { class: 'cx-btn', 'aria-label': 'Back', title: 'Back  Esc', onclick: () => this.closePicker() }, svg(ICONS.back)), h('b', null, title)),
      input,
      chips.childElementCount ? chips : null,
      p.kind === 'item'
        ? h(
            'button',
            { class: 'lo-paste', title: 'In the game, rest the pointer on an item and press Ctrl + C. Then press this, or paste into the search box.', onclick: () => void this.pasteFromGame(p.slot) },
            svg(ICONS.paste),
            h('span', null, 'Paste from game'),
            h('small', null, 'Ctrl + C over an item copies it, modifiers and all'),
          )
        : null,
      list,
    );
  }

  private pickerRows(p: Picking, q: string, cat: Catalog): HTMLElement[] {
    const l = this.ctx.build.loadout;
    const rows: HTMLElement[] = [];
    const more = (n: number) => (n > LIST_MAX ? h('div', { class: 'lo-more' }, `${n - LIST_MAX} more — type to narrow the list`) : null);

    if (p.kind === 'gem' || p.kind === 'support') {
      const hue = (g: Gem) => !g.h && (this.gemColour === 'all' || g.c === this.gemColour);
      const want = p.kind === 'gem' ? (g: Gem) => g.t !== 's' && hue(g) && (this.gemFilter === 'all' || g.t === this.gemFilter) : (g: Gem) => g.t === 's' && hue(g);
      const group = p.kind === 'support' ? l.skills[p.group] : null;
      const used = new Set(group?.supports ?? []);
      const recommended = p.kind === 'support' ? new Set(cat.gems.get(group?.gem ?? '')?.r ?? []) : new Set<string>();
      const ranked = cat.gemList
        .filter(want)
        .map((g) => ({ g, s: score(q, g.n, `${g.tags.join(' ')} ${g.d}`) }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => a.s - b.s || Number(recommended.has(b.g.id)) - Number(recommended.has(a.g.id)) || a.g.n.localeCompare(b.g.n));
      if (!q && recommended.size) {
        const rec = ranked.filter((x) => recommended.has(x.g.id));
        if (rec.length) {
          rows.push(h('div', { class: 'lm-label' }, 'Suggested for this skill'));
          for (const { g } of rec) rows.push(this.gemRow(g, p, used.has(g.id)));
          rows.push(h('div', { class: 'lm-label' }, 'All supports'));
        }
      }
      const shown = ranked.filter((x) => q || !recommended.has(x.g.id));
      for (const { g } of shown.slice(0, LIST_MAX)) rows.push(this.gemRow(g, p, used.has(g.id)));
      const m = more(shown.length);
      if (m) rows.push(m);
      if (!ranked.length) rows.push(h('div', { class: 'lm-empty' }, `No ${p.kind === 'gem' ? 'skill' : 'support'} gems match “${q}”`));
      return rows;
    }

    const target = p.slot;
    const fams = new Set<string>(typeof target === 'number' ? ['jewel'] : SLOTS.find((s) => s.id === target)!.families);
    const rank = (kind: 'unique' | 'base') =>
      (kind === 'unique' ? (cat.uniqueList as (BaseItem | UniqueItem)[]) : cat.baseList)
        .filter((it) => fams.has(it.f))
        .map((it) => ({ it, s: score(q, it.n, `${it.c} ${'b' in it ? it.b ?? '' : ''} ${'m' in it ? (it.m ?? []).join(' ') : ''}`) }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => a.s - b.s || (kind === 'base' ? ((b.it as BaseItem).lv ?? 0) - ((a.it as BaseItem).lv ?? 0) : a.it.n.localeCompare(b.it.n)));
    const ranked = rank(p.tab);
    // a search looks in the other list as well: "sapphire ring" typed under Uniques finds the base type
    const other = p.tab === 'unique' ? 'base' : 'unique';
    const elsewhere = q ? rank(other) : [];
    // what the character could wear today: level and attributes from class, tree and gear
    const have = requirementCheck(this.ctx.build, cat).have;
    const needs = (it: BaseItem | UniqueItem) => {
      const out: string[] = [];
      if (it.lv && it.lv > l.level) out.push(`level ${it.lv}`);
      (['str', 'dex', 'int'] as const).forEach((k, i) => {
        const v = it.rq?.[i] ?? 0;
        if (v > have[k]) out.push(`${v} ${k[0].toUpperCase()}${k.slice(1)}`);
      });
      return out;
    };
    const rowOf = (it: BaseItem | UniqueItem, kind: 'unique' | 'base') => {
      const b = kind === 'base' ? (it as BaseItem) : null;
      const short = needs(it);
      const row = h(
          'button',
          {
            class: `lo-pick${kind === 'unique' ? ' unique' : ''}`,
            role: 'option',
            onclick: () => {
              const keep = typeof target === 'number' ? l.jewels[target] : l.gear[target];
              const item: GearItem = { kind, id: it.id, mods: keep && keep.kind === kind ? keep.mods : [] };
              this.edit((x) => {
                if (typeof target === 'number') x.jewels[target] = item;
                else x.gear[target] = item;
              });
              this.select(typeof target === 'number' ? { kind: 'jewel', id: target } : { kind: 'slot', slot: target });
              this.pulse(typeof target === 'number' ? '.lm-jewel.on' : '.slot.on');
            },
          },
          art(it.i, it.n, 'item-art'),
          h(
            'span',
            { class: 'lo-pick-name' },
            h('b', null, it.n, short.length ? h('em', { class: 'lo-short', title: 'Your character can’t wear this yet' }, `needs ${short.join(', ')}`) : null),
            h('small', null, b ? [it.c, b.lv ? `level ${b.lv}` : '', itemProps(b)].filter(Boolean).join(' · ') : [(it as UniqueItem).b ?? it.c, (it as UniqueItem).lv ? `level ${(it as UniqueItem).lv}` : '', ...((it as UniqueItem).m ?? []).slice(0, 2).map(plain)].filter(Boolean).join(' · ')),
          ),
        );
      // resting on a row shows the whole item, as on the doll
      itemTip(row, { kind, id: it.id, mods: [] }, cat, typeof target === 'number' ? 'Jewel' : SLOTS.find((x) => x.id === target)!.label, short.length ? short : undefined);
      return row;
    };
    for (const { it } of ranked.slice(0, LIST_MAX)) rows.push(rowOf(it, p.tab));
    const m = more(ranked.length);
    if (m) rows.push(m);
    if (elsewhere.length) {
      rows.push(h('div', { class: 'lo-also' }, other === 'base' ? 'Base types' : 'Uniques', h('small', null, String(elsewhere.length))));
      const few = ranked.length ? 8 : LIST_MAX;
      for (const { it } of elsewhere.slice(0, few)) rows.push(rowOf(it, other));
      if (elsewhere.length > few) rows.push(h('div', { class: 'lo-more' }, `${elsewhere.length - few} more under ${other === 'base' ? 'Base types' : 'Uniques'}`));
    }
    if (!ranked.length && !elsewhere.length) rows.push(h('div', { class: 'lm-empty' }, q ? `Nothing matches “${q}”` : 'Nothing fits this slot'));
    return rows;
  }

  /** A short flare on what was just equipped or socketed. */
  private pulse(selector: string) {
    const el = this.stage.querySelector<HTMLElement>(selector);
    if (el) gsap.fromTo(el, { '--flare': 1 }, { '--flare': 0, duration: 1.1, ease: 'power2.out' });
  }

  private gemRow(g: Gem, p: Picking, inUse: boolean): HTMLElement {
    const row = h(
      'button',
      {
        class: `lo-pick${inUse ? ' used' : ''}`,
        role: 'option',
        '--c': GEM_COLOUR[g.c],
        disabled: inUse,
        onclick: () => {
          if (p.kind === 'gem') {
            const at = p.group;
            this.edit((x) => {
              if (at < x.skills.length) x.skills[at].gem = g.id;
              else x.skills.push({ gem: g.id, supports: [] });
            });
            this.select({ kind: 'skill', group: at });
          } else if (p.kind === 'support') {
            this.edit((x) => {
              const s = x.skills[p.group];
              if (s) s.supports[Math.min(p.index, s.supports.length)] = g.id;
            });
            this.select({ kind: 'skill', group: p.group });
          }
        },
      },
      gemArt(g, g.id, p.kind === 'support' ? 'sup-art' : 'gem-art'),
      h('span', { class: 'lo-pick-name' }, h('b', null, g.n, g.l ? h('em', null, 'lineage') : null, inUse ? h('em', null, 'linked') : null), h('small', null, g.d ? plain(g.d) : g.tags.map(TAG_LABEL).join(' · '))),
    );
    gemTip(row, g);
    return row;
  }
}
