import gsap from 'gsap';
import type { KeywordEntry, SkillEntry } from '../data/glossary';
import { cleanStat, type TreeNode } from '../data/model';
import type { Attr } from '../state/build';
import { aggregateStats } from '../state/stats';
import type { Ctx, InspectTarget } from './context';
import { h, svg } from './dom';
import { ICONS } from './icons';
import { markup } from './markup';
import { skillIcon } from './sprites';
import { Catalog, itemName, type UniqueItem } from '../data/catalog';
import { kindLabel } from './tooltip';

type Mode = 'open' | 'forward' | 'back' | 'swap' | 'refresh';
type Side = 'left' | 'right';

interface Frame {
  target: InspectTarget;
  /** Where the page was scrolled to when the reader moved on, restored when they come back. */
  scroll: number;
}

const GRANT_LINE = /^Grants Skill: <underline>\{([^}]*)\}$/;
const RANK: Record<string, number> = { keystone: 0, notable: 1, jewel: 2, normal: 3 };
const SHEET_WIDTH = 640;
/** Gap between a docked card and the window edge. */
const EDGE = 14;
const SIDE_KEY = 'pathweaver:card-side';
/** Anything in the card that leads to a glossary page, and so gets a hover preview. */
const LINK = '.kw[data-kw],.kw[data-skill],.cx-skill[data-skill],.cx-ref[data-kw]';
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const sameTarget = (a: InspectTarget, b: InspectTarget) =>
  a.type === b.type &&
  (a.type === 'node' ? a.node === (b as typeof a).node : a.type === 'keyword' ? a.id === (b as typeof a).id : a.name.toLowerCase() === (b as typeof a).name.toLowerCase());

/**
 * The card that opens when a node is clicked and stays until it is closed. Keywords and granted
 * skills inside it are links that slide their own page into the same card, so the reader can keep
 * following references, step back one page at a time, or close the whole thing.
 */
export class Inspector {
  readonly el = h('section', { class: 'codex', role: 'dialog', 'aria-label': 'Details', 'data-state': 'closed' });
  /** The tree node the card is attached to, kept highlighted on the tree. */
  onAnchor: (node: TreeNode | null) => void = () => {};
  /** Called to clear a keyword highlight this card put on the tree. */
  onClearHighlight: () => void = () => {};

  private card = h('div', { class: 'cx-card glass' });
  private backBtn: HTMLButtonElement;
  private crumbs = h('nav', { class: 'cx-crumbs', 'aria-label': 'Path' });
  private viewport = h('div', { class: 'cx-view' });
  private peek = h('div', { class: 'cx-peek glass', role: 'tooltip' });
  /** Marks the node the card belongs to, so it can be found again after panning. */
  private ring = h('div', { class: 'cx-ring', 'aria-hidden': 'true', html: '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" vector-effect="non-scaling-stroke"/></svg>' });
  private peekTimer = 0;
  private peekFor: HTMLElement | null = null;

  private stack: Frame[] = [];
  private page: HTMLElement | null = null;
  private anchorNode: TreeNode | null = null;
  private pos = { x: 0, y: 0 };
  /** Corner the reader last chose with the swap button. */
  private prefSide: Side = localStorage.getItem(SIDE_KEY) === 'left' ? 'left' : 'right';
  /** Corner in use, which differs from the preference when that one would cover the node. */
  private side: Side = this.prefSide;
  private settled = false;
  private wasMoving = false;
  /** Width left for the tree, to notice the drawer opening or the window resizing. */
  private room = 0;
  private findBtn: HTMLButtonElement;
  /** On a phone, the pinned node last checked for being hidden under the sheet. */
  private cleared: TreeNode | null = null;
  /** Node whose allocate / refund button is under the pointer, previewed on the tree. */
  private previewing: TreeNode | null = null;

  constructor(private ctx: Ctx) {
    this.backBtn = h('button', { class: 'cx-btn cx-back', 'aria-label': 'Back', title: 'Back  (Backspace)', onclick: () => this.back() });
    this.backBtn.append(svg(ICONS.back));
    const closeBtn = h('button', { class: 'cx-btn cx-close', 'aria-label': 'Close', title: 'Close  (Esc)', onclick: () => this.close() });
    closeBtn.append(svg(ICONS.close));
    const sideBtn = h('button', { class: 'cx-btn cx-side', 'aria-label': 'Move to the other corner', title: 'Move to the other corner', onclick: () => this.swapSide() });
    sideBtn.append(svg(ICONS.swap));
    // the card no longer sits next to its node, so offer a way back to it after panning away
    this.findBtn = h('button', {
      class: 'cx-btn cx-find',
      'aria-label': 'Show this passive on the tree',
      title: 'Show on the tree',
      onclick: () => {
        const n = this.anchorNode;
        if (n) this.ctx.view.flyToNode(n, Math.max(this.ctx.view.camera.zoom, 0.5), 0.9);
      },
    });
    this.findBtn.append(svg(ICONS.home));
    this.findBtn.hidden = true;
    this.card.append(h('header', { class: 'cx-bar' }, this.backBtn, this.crumbs, this.findBtn, sideBtn, closeBtn), this.viewport);
    this.el.append(this.card);
    ctx.root.prepend(this.ring); // under every panel, like the node labels
    ctx.root.append(this.el, this.peek);

    this.card.addEventListener('click', (e) => this.follow(e));
    this.card.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if ((e.key === 'Enter' || e.key === ' ') && t.matches('a[role="button"]')) {
        e.preventDefault();
        t.click();
      }
    });
    this.card.addEventListener('pointerover', (e) => {
      this.hoverLink(e);
      // delegated, so the preview survives the page being re-rendered under the pointer
      const top = this.stack[this.stack.length - 1]?.target;
      const el = e.target as HTMLElement;
      const on = top?.type === 'node' && el.closest('.cx-act.preview') ? top.node : null;
      // a row or chip naming another node points that node out on the tree
      // (a finger has no hover: a tap would leave the node lit with nothing to put it out)
      const row = on || e.pointerType === 'touch' ? null : el.closest<HTMLElement>('[data-node]');
      const other = row && this.card.contains(row) ? this.ctx.model.nodes.get(Number(row.dataset.node)) ?? null : null;
      this.setPreview(on ?? other, !on);
    });
    this.card.addEventListener('pointerleave', () => this.setPreview(null));
    this.card.addEventListener('scroll', () => this.hidePeek(), true); // scroll does not bubble
    this.card.addEventListener('pointerout', (e) => {
      if ((e.target as HTMLElement).closest(LINK) === this.peekFor) this.hidePeek();
    });
    // capture phase: Escape closes the card before it reaches the search-clearing shortcut
    document.addEventListener(
      'keydown',
      (e) => {
        if (!this.isOpen || e.defaultPrevented) return;
        const typing = (e.target as HTMLElement).tagName === 'INPUT';
        if (e.key === 'Escape' && !typing) {
          e.stopImmediatePropagation();
          this.close();
        } else if (!typing && (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft'))) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.back();
        } else if (e.key === 'Enter' && !typing && !e.repeat && !(e.target as HTMLElement).closest('a,button,[tabindex]')) {
          // Enter takes or refunds the node the card is showing, unless a control has focus
          const top = this.stack[this.stack.length - 1]?.target;
          if (top?.type !== 'node' || top.node.kind === 'classStart' || top.node.kind === 'ascStart') return;
          e.preventDefault();
          e.stopImmediatePropagation();
          // a stray key press must not cut a branch off: that takes the button
          if (this.ctx.build.allocated.has(top.node.id) && this.ctx.build.orphansOf(top.node.id).length > 1) return;
          this.ctx.view.toggle(top.node);
        }
      },
      true,
    );

    ctx.build.on((e) => {
      if (!this.isOpen) return;
      if (e.type === 'loadout') {
        // only a jewel socket's card shows loadout data (the jewel in it)
        const top = this.stack[this.stack.length - 1].target;
        if (top.type === 'node' && top.node.kind === 'jewel') this.show('refresh');
        return;
      }
      // a class or ascendancy change can remove the very node this card is about
      if (this.stack.some((f) => f.target.type === 'node' && !ctx.build.isAvailable(f.target.node))) this.close();
      else this.show('refresh');
    });
  }

  get isOpen() {
    return this.stack.length > 0;
  }

  /** How many pages deep the reader is. */
  get depth() {
    return this.stack.length;
  }

  get anchor() {
    return this.anchorNode;
  }

  /** Start a fresh trail at `target`, replacing whatever the card was showing. */
  open(target: InspectTarget) {
    if (!this.valid(target)) return;
    const wasOpen = this.isOpen;
    if (wasOpen && this.stack.length === 1 && sameTarget(this.stack[0].target, target)) return;
    this.stack = [{ target, scroll: 0 }];
    this.show(wasOpen ? 'swap' : 'open');
  }

  /** Go one page deeper. */
  push(target: InspectTarget) {
    if (!this.valid(target)) return;
    if (!this.isOpen) return this.open(target);
    const top = this.stack[this.stack.length - 1];
    if (sameTarget(top.target, target)) return;
    top.scroll = this.page?.querySelector('.cx-scroll')?.scrollTop ?? 0;
    this.stack.push({ target, scroll: 0 });
    this.show('forward');
  }

  back() {
    if (this.stack.length <= 1) return this.close();
    this.stack.pop();
    this.show('back');
  }

  private backTo(index: number) {
    if (index >= this.stack.length - 1) return;
    this.stack.length = index + 1;
    this.show('back');
  }

  close() {
    if (!this.isOpen) return;
    this.stack = [];
    this.hidePeek();
    this.setPreview(null);
    this.clearHighlight();
    this.setAnchor(null);
    this.cleared = null;
    this.ctx.view.camera.inset.bottom = 0;
    this.setSheet(0);
    this.el.dataset.state = 'closing';
    const done = () => {
      if (this.isOpen) return;
      this.el.dataset.state = 'closed';
      this.ring.classList.remove('on');
      this.viewport.replaceChildren();
      this.page = null;
      this.settled = false;
    };
    gsap.killTweensOf(this.card);
    if (reduceMotion()) {
      gsap.set(this.card, { opacity: 0 });
      done();
    } else gsap.to(this.card, { opacity: 0, scale: 0.94, y: 8, duration: 0.2, ease: 'power2.in', onComplete: done });
  }

  private setPreview(n: TreeNode | null, gentle = false) {
    if (n === this.previewing) return;
    this.previewing = n;
    if (gentle) this.ctx.view.showNode(n);
    else this.ctx.view.setHover(n, true);
  }


  private valid(t: InspectTarget) {
    const { codex } = this.ctx;
    return t.type === 'node' ? t.node.kind !== 'mastery' : t.type === 'keyword' ? !!codex.keyword(t.id) : !!codex.skill(t.name);
  }

  // ------------------------------------------------------------------ navigation

  private follow(e: MouseEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-kw],[data-skill],[data-node],[data-crumb]');
    if (!el || !this.card.contains(el)) return;
    this.hidePeek();
    if (el.dataset.crumb !== undefined) return this.backTo(Number(el.dataset.crumb));
    if (el.dataset.kw) return this.push({ type: 'keyword', id: el.dataset.kw });
    if (el.dataset.skill) return this.push({ type: 'skill', name: el.dataset.skill });
    const node = this.ctx.model.nodes.get(Number(el.dataset.node));
    if (!node) return;
    this.push({ type: 'node', node });
    this.ctx.view.flyToNode(node, Math.max(this.ctx.view.camera.zoom, 0.5), 1.1);
  }

  private setAnchor(n: TreeNode | null) {
    if (n === this.anchorNode) return;
    this.anchorNode = n;
    this.findBtn.hidden = !n;
    this.onAnchor(n);
  }

  private title(t: InspectTarget): string {
    const { build, codex } = this.ctx;
    if (t.type === 'keyword') return codex.keyword(t.id)?.name ?? t.id;
    if (t.type === 'skill') return codex.skill(t.name)?.name ?? t.name;
    return t.node.kind === 'classStart' ? build.cls?.name ?? t.node.name : cleanStat(build.view(t.node).name) || 'Passive';
  }

  private show(mode: Mode) {
    const top = this.stack[this.stack.length - 1];
    let anchor: TreeNode | null = null;
    for (let i = this.stack.length - 1; i >= 0 && !anchor; i--) {
      const t = this.stack[i].target;
      if (t.type === 'node') anchor = t.node;
    }
    this.setAnchor(anchor);

    this.backBtn.disabled = this.stack.length < 2;
    this.card.classList.toggle('deep', this.stack.length > 1);
    this.crumbs.replaceChildren(
      ...this.stack.flatMap((f, i) => {
        const last = i === this.stack.length - 1;
        const crumb = last ? h('span', { class: 'cx-crumb here', 'aria-current': 'page' }, this.title(f.target)) : h('button', { class: 'cx-crumb', 'data-crumb': i }, this.title(f.target));
        return i ? [h('i', { class: 'cx-sep' }, '›'), crumb] : [crumb];
      }),
    );
    this.crumbs.scrollLeft = this.crumbs.scrollWidth;

    const t = top.target;
    const page = t.type === 'node' ? this.nodePage(t.node) : t.type === 'keyword' ? this.keywordPage(this.ctx.codex.keyword(t.id)!) : this.skillPage(this.ctx.codex.skill(t.name)!);
    this.swap(page, mode, top.scroll);
    // the node, or the path to it, may have changed: make sure the card is not sitting on them
    this.chooseSide(mode !== 'open');

    if (mode === 'open') {
      this.el.dataset.state = 'open';
      this.place(true);
      gsap.killTweensOf(this.card);
      if (reduceMotion()) gsap.set(this.card, { opacity: 1, scale: 1, y: 0 });
      else gsap.fromTo(this.card, { opacity: 0, scale: 0.9, y: 12 }, { opacity: 1, scale: 1, y: 0, duration: 0.42, ease: 'back.out(1.5)' });
    } else if (this.el.dataset.state !== 'open') {
      // reopened while the closing animation was still running
      this.el.dataset.state = 'open';
      gsap.killTweensOf(this.card);
      gsap.to(this.card, { opacity: 1, scale: 1, y: 0, duration: 0.2 });
    }
  }

  /** Swap the visible page, sliding in the direction of travel while the card resizes to fit. */
  private swap(next: HTMLElement, mode: Mode, scroll: number) {
    const view = this.viewport;
    const prev = this.page;
    this.page = next;
    gsap.killTweensOf(view);
    for (const c of [...view.children]) {
      if (c !== prev) {
        gsap.killTweensOf(c);
        c.remove();
      }
    }
    const restore = () => {
      const s = next.querySelector('.cx-scroll');
      if (s) s.scrollTop = scroll;
    };
    if (!prev || mode === 'refresh' || mode === 'open' || reduceMotion()) {
      const keep = mode === 'refresh' ? prev?.querySelector('.cx-scroll')?.scrollTop ?? 0 : scroll;
      if (prev) gsap.killTweensOf(prev);
      prev?.remove();
      view.style.height = '';
      view.append(next);
      scroll = keep;
      restore();
      return;
    }

    const from = view.offsetHeight;
    gsap.killTweensOf(prev);
    prev.classList.add('leaving');
    view.append(next);
    view.style.height = 'auto';
    const to = next.offsetHeight;
    restore();
    const dir = mode === 'back' ? -1 : 1;
    const dx = mode === 'swap' ? 0 : 30 * dir;
    const dy = mode === 'swap' ? 8 : 0;
    gsap.to(prev, { x: -dx, y: -dy, opacity: 0, duration: 0.2, ease: 'power2.in', onComplete: () => prev.remove() });
    gsap.fromTo(next, { x: dx, y: dy, opacity: 0 }, { x: 0, y: 0, opacity: 1, duration: 0.38, delay: 0.07, ease: 'power3.out', clearProps: 'transform,opacity' });
    gsap.fromTo(view, { height: from }, { height: to, duration: 0.4, ease: 'power3.inOut', onComplete: () => (view.style.height = '') });
  }

  // ------------------------------------------------------------------ placement

  /**
   * Call every frame. The card sits in a top corner, clear of the tree, so the node and the path
   * leading to it stay in view; a ring on the tree marks the node it belongs to.
   */
  place(snap = false) {
    if (this.el.dataset.state === 'closed') return;
    const { view } = this.ctx;
    const cam = view.camera;
    const vh = cam.height;
    const w = this.el.offsetWidth;
    const ht = this.el.offsetHeight;
    const n = this.anchorNode;
    this.ring.classList.toggle('on', !!n);
    if (n) {
      const c = view.screenOf(n);
      const d = Math.max(n.radius * cam.zoom * 2.5, 40);
      this.ring.style.transform = `translate3d(${(c.x - 50).toFixed(1)}px, ${(c.y - 50).toFixed(1)}px, 0) scale(${(d / 100).toFixed(4)})`;
    }
    // once the view comes to rest, check the card has not ended up on top of its own node
    // ...and the same when the drawer opens or the window is resized
    const moving = cam.isMoving;
    const room = cam.width - cam.inset.right;
    if ((this.wasMoving && !moving) || room !== this.room) this.chooseSide();
    this.wasMoving = moving;
    this.room = room;

    let x: number;
    let y: number;
    if (cam.width <= SHEET_WIDTH) {
      // phones: a sheet along the bottom edge
      x = (cam.width - w) / 2;
      y = vh - ht - 10;
      this.card.style.transformOrigin = '50% 100%';
      // The sheet covers the lower part of the screen. Tell the camera, so "centre this node"
      // means the middle of what is left, and bring a newly pinned node out from under it.
      cam.inset.bottom = this.isOpen ? Math.min(ht + 10, vh * 0.62) : 0;
      this.setSheet(this.isOpen ? ht + 10 : 0); // toasts rise above it
      if (n && !moving && n !== this.cleared && this.isOpen) {
        this.cleared = n;
        const c = view.screenOf(n);
        if (c.y > vh - ht - 40 || c.y < 130) cam.flyTo(n.x, n.y, cam.zoom, 0.55);
      }
    } else {
      cam.inset.bottom = 0;
      this.setSheet(0);
      const slot = this.slot(this.side, w);
      x = slot.x;
      y = slot.y;
      this.card.style.transformOrigin = this.side === 'left' ? '0% 0%' : '100% 0%';
    }

    if (snap || this.settled) {
      this.pos.x = x;
      this.pos.y = y;
      this.settled = true;
    } else {
      this.pos.x += (x - this.pos.x) * 0.2;
      this.pos.y += (y - this.pos.y) * 0.2;
      if (Math.abs(x - this.pos.x) + Math.abs(y - this.pos.y) < 0.6) this.settled = true;
    }
    this.el.style.transform = `translate3d(${Math.round(this.pos.x)}px, ${Math.round(this.pos.y)}px, 0)`;
  }

  private sheet = -1;

  /** Height of the phone sheet, published for anything that must stay clear of it. */
  private setSheet(px: number) {
    if (px === this.sheet) return;
    this.sheet = px;
    this.ctx.root.style.setProperty('--sheet', `${px}px`);
  }

  /** Top-left position of the card when docked in a corner. */
  private slot(side: Side, w: number) {
    const cam = this.ctx.view.camera;
    const right = cam.width - cam.inset.right; // stays clear of the summary drawer
    // below the top bar, which wraps onto a second row on narrow windows
    return { x: side === 'left' ? EDGE + cam.inset.left : Math.max(EDGE, right - w - EDGE), y: cam.width <= 760 ? 124 : 72 };
  }

  /**
   * Pick the corner that hides less of what the reader is looking at: the pinned node above all,
   * then the nodes on the path to it. The reader's preferred corner wins a tie.
   */
  private chooseSide(glide = true) {
    const { view, build, model } = this.ctx;
    const n = this.anchorNode;
    let next = this.prefSide;
    if (n && view.camera.width > SHEET_WIDTH) {
      const w = this.el.offsetWidth || 384;
      const ht = Math.max(this.el.offsetHeight, 280);
      // the pinned node's name hangs beside and below it, so it needs more room than a path node
      const points = [{ ...view.screenOf(n), weight: 6, pad: 110 }];
      for (const id of build.pathTo(n.id) ?? []) if (id !== n.id) points.push({ ...view.screenOf(model.nodes.get(id)!), weight: 1, pad: 34 });
      const hidden = (side: Side) => {
        const s = this.slot(side, w);
        return points.reduce((sum, p) => sum + (p.x > s.x - p.pad && p.x < s.x + w + p.pad && p.y > s.y - 34 && p.y < s.y + ht + 34 ? p.weight : 0), 0);
      };
      const other: Side = this.prefSide === 'left' ? 'right' : 'left';
      if (hidden(other) < hidden(this.prefSide)) next = other;
    }
    if (next === this.side) return;
    this.side = next;
    if (glide) this.settled = false; // slide across rather than jump
  }

  /** The swap button: move the card to the other corner and remember that as the preference. */
  private swapSide() {
    this.prefSide = this.side === 'left' ? 'right' : 'left';
    localStorage.setItem(SIDE_KEY, this.prefSide);
    this.side = this.prefSide;
    this.settled = false;
  }

  // ------------------------------------------------------------------ hover preview

  private hoverLink(e: PointerEvent) {
    if (e.pointerType === 'touch') return;
    const link = (e.target as HTMLElement).closest<HTMLElement>(LINK);
    if (!link || link === this.peekFor) return;
    this.hidePeek();
    this.peekFor = link;
    this.peekTimer = window.setTimeout(() => this.showPeek(link), 320);
  }

  private showPeek(link: HTMLElement) {
    const { codex } = this.ctx;
    let title: string;
    let kind: string;
    let text: string;
    if (link.dataset.kw) {
      const k = codex.keyword(link.dataset.kw);
      if (!k) return;
      title = k.name;
      kind = 'Keyword';
      text = k.text.split(/\n{2,}/)[0];
    } else {
      const s = codex.skill(link.dataset.skill ?? '');
      if (!s) return;
      title = s.name;
      kind = 'Skill';
      text = s.desc ?? s.sets[0]?.stats.slice(0, 2).join('\n') ?? '';
    }
    const clipped = text.length > 230 ? `${text.slice(0, text.lastIndexOf(' ', 220))}…` : text;
    const body = h('div', { class: 'pk-text' });
    // a clipped line can end inside a "[…]" token, so drop any half-open bracket before rendering
    body.append(markup(clipped.replace(/\[[^\]]*…$/, '…'), codex, { interactive: false, numbers: false }));
    this.peek.replaceChildren(h('div', { class: 'pk-kind' }, kind), h('div', { class: 'pk-name' }, title), body, h('div', { class: 'pk-more' }, 'Click to open'));
    const r = link.getBoundingClientRect();
    const w = this.peek.offsetWidth;
    const ht = this.peek.offsetHeight;
    const x = Math.min(Math.max(10, r.left + r.width / 2 - w / 2), innerWidth - w - 10);
    const below = r.bottom + 8 + ht < innerHeight - 8;
    const y = below ? r.bottom + 8 : r.top - ht - 8;
    this.peek.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    this.peek.classList.add('show');
  }

  private hidePeek() {
    clearTimeout(this.peekTimer);
    this.peekFor = null;
    this.peek.classList.remove('show');
  }

  // ------------------------------------------------------------------ tree highlight

  private highlightOwner(id: string) {
    return `codex:${id}`;
  }

  private clearHighlight() {
    if (this.ctx.view.searchOwner.startsWith('codex:')) this.onClearHighlight();
  }

  private toggleHighlight(id: string, nodes: TreeNode[]) {
    const { view } = this.ctx;
    if (view.searchOwner === this.highlightOwner(id)) this.onClearHighlight();
    else {
      view.setSearch(new Set(nodes.map((n) => n.id)), this.highlightOwner(id));
      view.frameNodes(nodes);
    }
    this.show('refresh');
  }

  // ------------------------------------------------------------------ pages

  private pageShell(head: HTMLElement, body: (HTMLElement | null)[], foot?: HTMLElement | null) {
    return h('div', { class: 'cx-page' }, head, h('div', { class: 'cx-scroll' }, body), foot);
  }

  /** A stat line; one that grants a known skill becomes a row that opens the skill. */
  private line(text: string): HTMLElement {
    const { codex } = this.ctx;
    const grant = text.match(GRANT_LINE);
    const skill = grant ? codex.skill(grant[1]) : undefined;
    if (skill) return this.skillRow(skill);
    const el = h('div', { class: 'cx-stat' });
    el.append(markup(text, codex));
    return el;
  }

  private skillArt(s: SkillEntry, size: number): HTMLElement {
    const url = this.ctx.codex.iconUrl(s);
    const el = h('i', { class: `cx-skill-art${url ? '' : ' blank'}`, style: { width: `${size}px`, height: `${size}px` } });
    if (url) el.style.backgroundImage = `url("${url}")`;
    return el;
  }

  private skillRow(s: SkillEntry): HTMLElement {
    const tags = h('span', { class: 'sk-tags' });
    tags.append(markup(s.tags, this.ctx.codex, { interactive: false, numbers: false }));
    const row = h('button', { class: 'cx-skill', 'data-skill': s.name }, this.skillArt(s, 38), h('span', { class: 'sk-text' }, h('small', null, 'Grants skill'), h('b', null, s.name), tags));
    const chev = svg(ICONS.next);
    chev.classList.add('sk-chev');
    row.append(chev);
    return row;
  }

  private nodeRow(n: TreeNode, count = 1): HTMLElement {
    const { build } = this.ctx;
    const v = build.view(n);
    const taken = build.allocated.has(n.id);
    const sub = count > 1 ? `${kindLabel(n, this.ctx).label} · ${count} on the tree` : kindLabel(n, this.ctx).label;
    const cost = taken ? null : build.costOf(n);
    return h(
      'button',
      { class: `cx-node ${n.kind}${taken ? ' taken' : ''}`, 'data-node': n.id },
      skillIcon(v.icon, n.kind, 30),
      h('span', { class: 'nd-text' }, h('b', null, cleanStat(v.name) || 'Passive'), h('span', null, sub)),
      taken ? h('em', null, 'Allocated') : cost !== null ? h('em', { class: 'cost', title: 'Points to reach it by the shortest path' }, cost === 0 ? 'Free' : `${cost} pt${cost === 1 ? '' : 's'}`) : null,
    );
  }

  private section(title: string, aside: string | null, ...children: (HTMLElement | null)[]) {
    return h('section', { class: 'cx-section' }, h('h4', null, h('span', null, title), aside ? h('small', null, aside) : null), children);
  }

  private nodePage(n: TreeNode): HTMLElement {
    const { build, model, view } = this.ctx;
    const v = build.view(n);
    const { label, colour } = kindLabel(n, this.ctx);
    const allocated = build.allocated.has(n.id);
    const isRoot = n.kind === 'classStart' || n.kind === 'ascStart';

    const head = h(
      'div',
      { class: 'cx-head', '--tt': colour },
      skillIcon(v.icon, n.kind, 46),
      h(
        'div',
        { class: 'cx-titles' },
        h('div', { class: 'cx-kind' }, h('span', null, label), allocated && !isRoot ? h('span', { class: 'state on' }, 'Allocated') : null),
        h('h2', { class: 'cx-name' }, this.title({ type: 'node', node: n })),
      ),
    );

    const body: (HTMLElement | null)[] = v.stats.map((s) => this.line(s));
    if (n.variants.length) {
      body.push(
        this.section(
          'One of these',
          'set by a choice elsewhere in this tree',
          ...n.variants
            .map((lines) => lines.filter((l) => !v.stats.includes(l)))
            .filter((lines) => lines.length)
            // a lone skill row is already a box of its own
            .map((lines) => (lines.length === 1 && GRANT_LINE.test(lines[0]) && this.ctx.codex.skill(lines[0].match(GRANT_LINE)![1]) ? this.line(lines[0]) : h('div', { class: 'cx-variant' }, lines.map((l) => this.line(l))))),
        ),
      );
    }
    if (n.kind === 'jewel') {
      const it = build.loadout.jewels[n.id];
      if (it && allocated) {
        const cat = Catalog.peek();
        if (!cat) void Catalog.load().then((c) => c && this.isOpen && this.show('refresh'));
        const item = cat?.item(it.kind, it.id);
        const u = it.kind === 'unique' ? (item as UniqueItem | undefined) : undefined;
        const mods = [...(u?.im ?? []), ...(u?.m ?? []), ...it.mods.filter((m) => m.trim())];
        body.push(
          this.section(
            'Socketed',
            'set in Loadout · Equipment',
            h('div', { class: `cx-jewel${it.kind === 'unique' ? ' unique' : ''}` }, itemName(it, item)),
            ...mods.map((m) => h('div', { class: 'cx-stat' }, markup(m, this.ctx.codex))),
          ),
        );
      } else body.push(h('div', { class: 'cx-stat' }, allocated ? 'Empty. Choose a jewel for it in Loadout · Equipment (L).' : 'Holds a jewel that can alter passives around it.'));
    }
    if (isRoot) body.push(h('div', { class: 'cx-stat' }, n.kind === 'classStart' ? 'Where your path begins.' : 'The root of your ascendancy.'));
    if (n.flavour.length) body.push(h('div', { class: 'cx-flavour' }, n.flavour.join('\n')));
    if (!body.length) body.push(h('div', { class: 'cx-stat muted' }, 'This passive has no listed effect.'));

    // ---- what a click on the node would do
    let foot: HTMLElement | null = null;
    // buttons marked "preview" show on the tree exactly what they would change while hovered
    const act = (cls: string, text: string, sub: string, run: () => void, preview = true, key = preview) =>
      h('button', { class: `cx-act ${cls}${preview ? ' preview' : ''}`, onclick: run }, h('b', null, text), sub ? h('span', null, sub) : null, key ? h('kbd', { title: 'Press Enter' }, '↵') : null);
    if (!build.cls) {
      foot = h('div', { class: 'cx-foot' }, act('plain', 'Choose a class', 'to start allocating', () => this.ctx.needClass(), false));
    } else if (!isRoot && allocated) {
      const lost = build.orphansOf(n.id).filter((id) => id !== n.id);
      const extra = lost.length;
      // refunding a node that others hang from gives those up too: say what that costs
      if (extra > 0) body.push(this.routeTotals('Refunding also gives up', `${extra} node${extra === 1 ? '' : 's'} beyond it`, lost));
      foot = h('div', { class: 'cx-foot' }, act('refund', 'Refund', extra > 0 ? `also frees ${extra} node${extra > 1 ? 's' : ''} beyond it` : n.isFree ? 'free node' : 'returns 1 point', () => view.toggle(n), true, extra === 0));
      if (n.isAttribute) {
        const cur = build.attrChoice.get(n.id) ?? build.defaultAttr();
        foot.prepend(
          h(
            'div',
            { class: 'cx-attrs', role: 'group', 'aria-label': 'Attribute granted' },
            (['str', 'dex', 'int'] as Attr[]).map((a) =>
              h('button', { class: `cx-attr${a === cur ? ' on' : ''}`, '--c': `var(--${a})`, 'aria-pressed': String(a === cur), onclick: () => build.setAttr(n.id, a) }, { str: 'Strength', dex: 'Dexterity', int: 'Intelligence' }[a]),
            ),
          ),
        );
      }
    } else if (!isRoot) {
      const path = build.pathTo(n.id);
      if (path) {
        const before = path.slice(0, -1);
        if (before.length) body.push(this.routeTotals('Along the way', `${before.length} node${before.length === 1 ? '' : 's'} before it`, before));
        const cost = path.filter((id) => !model.nodes.get(id)!.isFree).length;
        const left = build.pointsTotal()[n.ascendancy ? 'asc' : 'main'] - build.pointsUsed()[n.ascendancy ? 'asc' : 'main'];
        const sub = cost > left ? `${cost} points · ${cost - left} more than you have left` : path.length > 1 ? `${cost} points along the shortest path` : cost === 1 ? '1 point' : 'free';
        foot = h('div', { class: 'cx-foot' }, act(`add${cost > left ? ' over' : ''}`, 'Allocate', sub, () => view.toggle(n)));
      } else {
        foot = h('div', { class: 'cx-foot' }, h('div', { class: 'cx-note' }, n.isMultipleChoiceOption ? 'Allocate its parent node first' : "Can't be reached from your tree"));
      }
    }
    return this.pageShell(head, body, foot);
  }

  /**
   * What a run of nodes adds up to. On the way to a target it is the rest of what the cost buys;
   * beyond a node being refunded it is what goes with it.
   */
  private routeTotals(title: string, aside: string, ids: number[]): HTMLElement {
    const { build, model, codex } = this.ctx;
    const named = ids.map((id) => model.nodes.get(id)!).filter((n) => n.kind === 'notable' || n.kind === 'keystone');
    const lines = aggregateStats(build, ids).map((l) => {
      const el = h('div', { class: 'cx-stat small' });
      el.append(markup(l.text, codex, { interactive: false }));
      return el;
    });
    const first = 4;
    return this.section(
      title,
      aside,
      named.length
        ? h('div', { class: 'cx-refs' }, named.map((s) => h('a', { class: `cx-ref ${s.kind}`, role: 'button', tabindex: '0', 'data-node': s.id }, cleanStat(build.view(s).name))))
        : null,
      ...lines.slice(0, first),
      lines.length > first ? h('details', { class: 'cx-fold' }, h('summary', null, `${lines.length - first} more`), lines.slice(first)) : null,
    );
  }

  private keywordPage(k: KeywordEntry): HTMLElement {
    const { codex, model, build, view } = this.ctx;
    const head = h('div', { class: 'cx-head', '--tt': 'var(--ice)' }, h('i', { class: 'cx-glyph' }, k.name.slice(0, 1)), h('div', { class: 'cx-titles' }, h('div', { class: 'cx-kind' }, h('span', null, 'Keyword')), h('h2', { class: 'cx-name' }, k.name)));

    const body: (HTMLElement | null)[] = k.text.split(/\n{2,}/).map((para) => {
      const p = h('p', { class: 'cx-p' });
      p.append(markup(para, codex, { numbers: false }));
      return p;
    });

    const nodes = codex.nodesWithKeyword(k.id, model, build).filter((n) => n.kind !== 'classStart' && n.kind !== 'ascStart');
    if (nodes.length) {
      // identical small passives are shown once, with a count
      const groups = new Map<string, { node: TreeNode; count: number; taken: boolean; cost: number }>();
      for (const n of nodes) {
        const v = build.view(n);
        const key = `${v.name}|${v.stats.join('|')}`;
        const g = groups.get(key);
        const taken = build.allocated.has(n.id);
        const cost = build.costOf(n) ?? Infinity;
        if (!g) groups.set(key, { node: n, count: 1, taken, cost });
        else {
          g.count++;
          // the copy nearest your build stands for the group, so its row leads somewhere useful
          if (cost < g.cost) Object.assign(g, { node: n, taken, cost });
        }
      }
      // nearest first: what you have, then what is cheapest to reach
      const rows = [...groups.values()].sort(
        (a, b) => a.cost - b.cost || (RANK[a.node.kind] ?? 3) - (RANK[b.node.kind] ?? 3) || a.node.name.localeCompare(b.node.name),
      );
      const shown = rows.slice(0, 6);
      const takenCount = nodes.filter((n) => build.allocated.has(n.id)).length;
      const on = view.searchOwner === this.highlightOwner(k.id);
      const toggle = h('button', { class: `cx-chip${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick: () => this.toggleHighlight(k.id, nodes) }, on ? 'Highlighted · clear' : `Show all ${nodes.length} on the tree`);
      body.push(
        this.section(
          'On your tree',
          `${nodes.length} passive${nodes.length === 1 ? '' : 's'}${takenCount ? ` · ${takenCount} allocated` : ''}${rows.length > 1 && build.cls ? ' · nearest first' : ''}`,
          ...shown.map((g) => this.nodeRow(g.node, g.count)),
          h('div', { class: 'cx-more' }, rows.length > shown.length ? h('span', null, `and ${rows.length - shown.length} more`) : null, toggle),
        ),
      );
    }
    // entries that build on this one, apart from those its own text already links to
    const linked = new Set([...k.text.matchAll(/\[([^\]|]+)/g)].map((m) => codex.keyword(m[1])?.name));
    const related = codex.mentionedBy(k.id).filter((r) => !linked.has(r.name));
    if (related.length) {
      const max = 14;
      body.push(
        this.section(
          'See also',
          related.length > max ? `${max} of ${related.length}` : null,
          h('div', { class: 'cx-refs' }, related.slice(0, max).map((r) => h('a', { class: 'cx-ref', role: 'button', tabindex: '0', 'data-kw': r.id }, r.name))),
        ),
      );
    }
    body.push(this.credit());
    return this.pageShell(head, body);
  }

  private skillPage(s: SkillEntry): HTMLElement {
    const { codex, model, build } = this.ctx;
    const tags = h('div', { class: 'cx-tags' });
    tags.append(markup(s.tags, codex, { numbers: false }));
    const head = h('div', { class: 'cx-head', '--tt': '#7fd6c2' }, this.skillArt(s, 46), h('div', { class: 'cx-titles' }, h('div', { class: 'cx-kind' }, h('span', null, 'Skill')), h('h2', { class: 'cx-name' }, s.name), s.tags ? tags : null));

    const body: (HTMLElement | null)[] = [];
    const props = [...s.props, ...(s.requires ? [`Requires: ${s.requires}`] : [])];
    if (props.length) {
      body.push(
        h(
          'div',
          { class: 'cx-props' },
          props.map((p) => {
            const i = p.indexOf(':');
            const value = h('b');
            value.append(markup(i < 0 ? p : p.slice(i + 1).trim(), codex, { numbers: false }));
            return h('div', { class: 'cx-prop' }, i < 0 ? null : h('span', null, p.slice(0, i)), value);
          }),
        ),
      );
    }
    if (s.desc) {
      const p = h('p', { class: 'cx-p' });
      p.append(markup(s.desc, codex, { numbers: false }));
      body.push(p);
    }
    for (const set of s.sets) {
      const lines = [...set.props, ...set.stats].map((t) => this.line(t));
      const titled = s.sets.length > 1 || (set.title && set.title.toLowerCase() !== s.name.toLowerCase());
      body.push(titled ? this.section(set.title || 'Effect', null, ...lines) : h('div', { class: 'cx-lines' }, lines));
    }
    if (s.quality.length) body.push(this.section('From quality', null, ...s.quality.map((t) => this.line(t))));
    if (s.note) body.push(h('p', { class: 'cx-flavour' }, s.note));

    const from = codex.nodesGrantingSkill(s.name, model, build);
    if (from.length) body.push(this.section('Granted by', null, ...from.slice(0, 4).map((n) => this.nodeRow(n))));

    const ranged = /\(\S+—\S+\)/.test(JSON.stringify([s.props, s.sets, s.quality]));
    body.push(this.credit(ranged ? 'Bracketed ranges run from gem level 1 to 20.' : s.setsAtLevel1 || s.source === 'export' ? 'Values shown at gem level 1.' : ''));
    return this.pageShell(head, body);
  }

  private credit(note = ''): HTMLElement {
    const src = this.ctx.codex.source;
    return h('div', { class: 'cx-credit' }, [note, src ? `Text via ${src}` : ''].filter(Boolean).join('  ·  '));
  }
}
