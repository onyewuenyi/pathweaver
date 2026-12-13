import gsap from 'gsap';
import { looksLikeItem } from '../state/itemtext';
import { themeFor } from '../theme';
import type { Ctx } from './context';
import { h, isMac, svg } from './dom';
import { ICONS } from './icons';
import type { ClassPicker } from './picker';
import { Builds } from './builds';
import { Search } from './search';
import { LoadoutPanel } from './loadout';
import { BuildSheet } from './sheet';
import { StageStrip } from './stages';
import { Compare } from './compare';
import { classThumb } from './sprites';
import type { Summary } from './summary';

const mod = isMac ? '⌘' : 'Ctrl';

function iconBtn(icon: string, tip: string, onclick: () => void, extra = ''): HTMLButtonElement {
  const b = h('button', { class: `icon-btn ${extra}`, 'data-tip': tip, 'aria-label': tip, onclick });
  b.append(svg(icon));
  return b;
}

/** Top bar, zoom dock, help, hint and toasts — plus the keyboard shortcuts that drive them. */
export class Hud {
  readonly search: Search;
  private topbar: HTMLElement;
  private chipPortrait = h('span', { class: 'portrait' });
  private chipName = h('b');
  private chipSub = h('span');
  private ptMain = this.point('Passives', 'pt-main');
  private ptAsc = this.point('Ascendancy', 'pt-asc');
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;
  private panelBtn: HTMLButtonElement;
  private buildsBtn!: HTMLButtonElement;
  readonly builds!: Builds;
  readonly loadout: LoadoutPanel;
  readonly sheet: BuildSheet;
  readonly stages: StageStrip;
  readonly compare: Compare;
  private refundBtn: HTMLButtonElement;
  private loadoutBtn: HTMLButtonElement;
  private help: HTMLElement;
  private hint: HTMLElement | null = null;
  private toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });

  constructor(private ctx: Ctx, private picker: ClassPicker, private summary: Summary) {
    const { build, view, root } = ctx;
    this.search = new Search(ctx);

    const brand = h('div', { class: 'brand glass' });
    brand.append(svg(ICONS.logo), h('span', null, 'Pathweaver'));
    const chip = h('button', { class: 'class-chip glass', 'aria-label': 'Change class or ascendancy', onclick: () => picker.open('class') }, this.chipPortrait, h('span', { class: 'names' }, this.chipName, this.chipSub));
    const chev = svg(ICONS.chev);
    chev.classList.add('chev');
    chip.append(chev);

    this.loadout = new LoadoutPanel(ctx);
    this.sheet = new BuildSheet(ctx);
    this.stages = new StageStrip(ctx);
    this.stages.onClearHighlight = () => this.search.reapply();
    this.compare = new Compare(ctx);
    this.compare.onClearHighlight = () => this.search.reapply();
    this.stages.onCompare = (name, code) => this.compare.open(name, code, 'this stage');
    this.loadoutBtn = h('button', { class: 'loadout-btn glass', 'data-tip': 'Equipment, skills and notes  L', 'aria-label': 'Open the loadout: equipment, skills and notes', onclick: () => this.loadout.toggle() }, svg(ICONS.gem), h('span', null, 'Loadout'));
    this.loadout.onShare = () => this.sheet.toggle(true);
    this.sheet.onEditLoadout = (tab) => this.loadout.show(tab ?? 'gear');
    this.sheet.onOpenSlot = (slot) => this.loadout.openSlot(slot);
    this.loadout.onToggle = (open) => this.loadoutBtn.classList.toggle('on', open);
    this.loadout.onCopyText = () => void this.sheet.copyText();
    this.loadout.onSaveImage = () => void this.sheet.saveImage();
    this.loadout.onChooseClass = () => this.picker.open('class');
    this.refundBtn = h('button', { class: 'refund-all', 'data-tip': 'Refund every passive and ascendancy point', 'aria-label': 'Refund all points', onclick: () => this.refundAll() }, svg(ICONS.reset), h('span', null, 'Refund all'));

    this.undoBtn = iconBtn(ICONS.undo, `Undo  ${mod} Z`, () => build.undo());
    this.redoBtn = iconBtn(ICONS.redo, `Redo  ${mod} ⇧ Z`, () => build.redo(), 'hide-sm');
    this.panelBtn = iconBtn(ICONS.panel, 'Build summary  S', () => summary.toggle(), 'tip-left');
    this.builds = new Builds(ctx);
    this.buildsBtn = iconBtn(ICONS.bookmark, 'Saved builds  B', () => this.builds.toggle(), 'tip-left');
    this.buildsBtn.dataset.buildsToggle = '';
    this.builds.onToggle = (open) => this.buildsBtn.classList.toggle('on', open);
    this.builds.onCompare = (name, code) => this.compare.open(name, code);
    // Pasting anywhere on the page does the obvious thing with what was pasted: a build opens,
    // an item copied in the game is equipped. Text fields keep their paste, and anything else
    // is left alone without comment.
    document.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text') ?? '';
      if (!text.trim()) return;
      const field = (e.target as HTMLElement | null)?.closest('input, textarea, [contenteditable]');
      // The search box is the most visible place to paste, so a build or an item pasted there is
      // taken as one. Anything else pasted there is a search, and every other field is left alone.
      const inSearch = !!field && this.search.el.contains(field);
      if (field && !inSearch) return;
      const item = looksLikeItem(text);
      if (inSearch && !item && !this.builds.isBuild(text)) return;
      if (inSearch) e.preventDefault();
      if (item) void this.loadout.pasteItem(text);
      else void this.builds.importText(text, true);
    });
    const actions = h(
      'div',
      { class: 'actions glass' },
      this.undoBtn,
      this.redoBtn,
      iconBtn(ICONS.share, 'Share this build', () => this.sheet.toggle()),
      this.buildsBtn,
      this.panelBtn,
    );

    this.topbar = h(
      'header',
      { class: 'topbar hidden' },
      h('div', { class: 'cluster left' }, brand, chip, this.loadoutBtn),
      this.search.el,
      h('div', { class: 'cluster right' }, h('div', { class: 'points-wrap glass' }, h('button', { class: 'points', title: 'Build summary  S', 'aria-label': 'Open the build summary', onclick: () => summary.toggle() }, this.ptMain.el, this.ptAsc.el), this.refundBtn), actions),
    );

    this.help = h(
      'div',
      { class: 'help glass' },
      h('h3', null, 'Shortcuts'),
      h(
        'dl',
        null,
        ...(
          [
            [['Click'], 'Pin a node’s card · follow its keywords'],
            [['Double-click'], 'Allocate the shortest path, or refund'],
            [['⇧', 'Click'], 'Allocate or refund in one click'],
            [['Enter'], 'Allocate or refund the pinned node'],
            [['Right-click'], 'Switch an attribute node'],
            [['Esc'], 'Close the card  ·  ⌫ steps back a page'],
            [['Scroll'], 'Zoom toward the cursor'],
            [['/'], 'Search  ·  ↵ shows a result, ' + mod + ' ↵ allocates it'],
            [[mod, 'Z'], 'Undo  ·  add ⇧ to redo'],
            [['F'], 'Fit the whole tree'],
            [['H'], 'Return to your start'],
            [['S'], 'Build summary'],
            [['B'], 'Saved builds  ·  ⇄ compares one with the tree on screen'],
            [[mod, 'V'], 'Paste a build to open it, or an item copied in the game to equip it'],
            [['C'], 'Change class'],
            [['L'], 'Loadout: equipment, skills, notes  ·  ←→↑↓ move between slots, Esc steps back'],
            [['[', ']'], 'Previous or next stage  ·  rest on a stage to see what it adds'],
          ] as [string[], string][]
        ).flatMap(([keys, text]) => [h('dt', null, keys.map((k) => h('kbd', null, k))), h('dd', null, text)]),
      ),
      h('p', null, 'Pathweaver is a fan-made planner, not affiliated with or endorsed by Grinding Gear Games. Tree data and artwork © Grinding Gear Games, from their official skill tree export.'),
    );

    const dock = h(
      'div',
      { class: 'dock glass' },
      iconBtn(ICONS.plus, 'Zoom in', () => view.camera.zoomBy(1.7), 'tip-left tip-up'),
      iconBtn(ICONS.minus, 'Zoom out', () => view.camera.zoomBy(1 / 1.7), 'tip-left tip-up'),
      h('div', { class: 'sep' }),
      iconBtn(ICONS.fit, 'Fit tree  F', () => view.camera.fit(), 'tip-left tip-up'),
      iconBtn(ICONS.home, 'Your start  H', () => view.focusClass(1.3), 'tip-left tip-up'),
      h('div', { class: 'sep' }),
      iconBtn(ICONS.help, 'Shortcuts  ?', () => this.help.classList.toggle('open'), 'tip-left tip-up'),
    );

    root.append(this.topbar, dock, this.help, this.toasts);
    root.classList.add('hud-hidden');

    summary.onToggle = (open) => {
      this.panelBtn.classList.toggle('on', open);
      view.camera.inset.right = open ? 362 : 0;
    };
    document.addEventListener('pointerdown', (e) => {
      if (this.help.classList.contains('open') && !this.help.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.dock')) this.help.classList.remove('open');
    });

    build.on((e) => {
      this.sync(e.type === 'allocate' || e.type === 'deallocate');
      if (e.type === 'allocate') this.dismissHint();
    });
    this.sync(false);
    this.bindKeys();
  }

  /** Slide the chrome in once the intro has played. */
  reveal() {
    this.topbar.classList.remove('hidden');
    this.ctx.root.classList.remove('hud-hidden');
  }

  private point(label: string, cls: string) {
    const value = h('span');
    const total = h('small');
    const bar = h('i');
    const el = h('div', { class: `pt ${cls}` }, h('div', { class: 'pt-label' }, label), h('div', { class: 'pt-value' }, value, total), h('div', { class: 'pt-bar' }, bar));
    return { el, value, total, bar, shown: -1, tween: null as gsap.core.Tween | null };
  }

  private setPoint(p: ReturnType<Hud['point']>, used: number, total: number, bump: boolean) {
    p.total.textContent = `/ ${total}`;
    p.bar.style.transform = `scaleX(${Math.min(1, used / total)})`;
    p.el.classList.toggle('over', used > total);
    if (p.shown === used) return;
    const from = { v: p.shown < 0 ? used : p.shown };
    p.shown = used;
    // a count still rolling from an earlier change must not land on top of this one
    p.tween?.kill();
    p.tween = bump ? gsap.to(from, { v: used, duration: 0.5, ease: 'power2.out', onUpdate: () => (p.value.textContent = String(Math.round(from.v))) }) : null;
    if (!bump) p.value.textContent = String(used);
    if (bump) {
      p.el.classList.remove('bump');
      void p.el.offsetWidth;
      p.el.classList.add('bump');
    }
  }

  private sync(bump: boolean) {
    const { build } = this.ctx;
    const c = build.cls;
    const theme = themeFor(c?.name);
    document.documentElement.style.setProperty('--accent', theme.accent);

    this.chipName.textContent = c?.name ?? 'Choose a class';
    this.chipSub.textContent = c ? build.asc?.name ?? (c.ascendancies.length ? 'Choose ascendancy' : 'No ascendancy') : 'to begin your tree';
    this.chipPortrait.style.backgroundImage = '';
    if (c) {
      const want = `${c.name}:${build.asc?.artIndex ?? 0}`;
      this.chipPortrait.dataset.want = want;
      void classThumb(c.name, build.asc?.artIndex ?? 0).then((url) => {
        if (url && this.chipPortrait.dataset.want === want) this.chipPortrait.style.backgroundImage = `url(${url})`;
      });
    }

    const used = build.pointsUsed();
    const total = build.pointsTotal();
    this.setPoint(this.ptMain, used.main, total.main, bump);
    this.setPoint(this.ptAsc, used.asc, total.asc, bump);
    this.ptAsc.el.style.opacity = build.asc ? '1' : '0.45';
    this.refundBtn.disabled = used.main + used.asc === 0;
    this.ptMain.el.title = `Level ${build.loadout.level}: ${total.main} passive points to spend`;
    this.undoBtn.disabled = !build.canUndo;
    this.redoBtn.disabled = !build.canRedo;
  }

  // ---------------------------------------------------------------- actions

  /** Take back every passive and ascendancy point in one step; skills, gear and notes stay. */
  refundAll() {
    const { build } = this.ctx;
    const used = build.pointsUsed();
    const n = used.main + used.asc;
    if (!build.cls || n === 0) return this.toast('No points to refund');
    build.resetPoints();
    this.toast(`Refunded all ${n} point${n === 1 ? '' : 's'}`, { label: 'Undo', run: () => build.undo(), hold: 8 });
  }

  toast(message: string, action?: { label: string; run: () => void; hold?: number }) {
    const el = h('div', { class: 'toast glass' }, message);
    const leave = () => gsap.to(el, { opacity: 0, y: 8, duration: 0.3, onComplete: () => el.remove() });
    if (action) {
      el.append(
        h(
          'button',
          {
            onclick: () => {
              action.run();
              leave();
            },
          },
          action.label,
        ),
      );
    }
    while (this.toasts.children.length > 2) this.toasts.firstElementChild!.remove();
    this.toasts.append(el);
    gsap.from(el, { opacity: 0, y: 14, scale: 0.96, duration: 0.4, ease: 'back.out(1.6)' });
    gsap.delayedCall(action ? action.hold ?? 5 : 2.6, leave);
  }

  /** One-time coaching line shown after the first class pick. */
  showHint() {
    if (this.hint || localStorage.getItem('pathweaver:hinted')) return;
    this.hint = h(
      'div',
      { class: 'hint glass' },
      h('span', { html: '<b>Click a node</b> to read it and follow its keywords' }),
      h('i'),
      h('span', { html: '<b>Double-click</b> to take the shortest path to it' }),
      h('span', { html: '<b>Scroll</b> to zoom, <b>drag</b> to pan' }),
    );
    this.ctx.root.append(this.hint);
    gsap.from(this.hint, { opacity: 0, y: 16, duration: 0.7, delay: 1.6, ease: 'power3.out' });
    gsap.delayedCall(16, () => this.dismissHint(false));
  }

  private dismissHint(remember = true) {
    const el = this.hint;
    if (!el) return;
    this.hint = null;
    if (remember) localStorage.setItem('pathweaver:hinted', '1');
    gsap.to(el, { opacity: 0, y: 10, duration: 0.4, onComplete: () => el.remove() });
  }

  // ---------------------------------------------------------------- keyboard

  private bindKeys() {
    const { build, view } = this.ctx;
    document.addEventListener('keydown', (e) => {
      const typing = (e.target as HTMLElement).tagName === 'INPUT';
      const cmd = e.metaKey || e.ctrlKey;
      if (cmd && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) build.redo();
        else build.undo();
        return;
      }
      if (cmd && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        build.redo();
        return;
      }
      if (e.key === 'Escape') {
        if (this.sheet.isOpen) this.sheet.toggle(false);
        else if (this.loadout.isOpen) this.loadout.escape();
        else if (this.compare.isOpen && !typing) this.compare.close();
        else if (this.builds.isOpen) this.builds.toggle(false);
        else if (this.picker.isOpen && build.cls) this.picker.close();
        else if (this.help.classList.contains('open')) this.help.classList.remove('open');
        else if (!typing) this.search.clear();
        return;
      }
      if (typing || cmd || e.altKey || this.picker.isOpen) return;
      const pan = 140 / view.camera.zoom;
      switch (e.key) {
        case '/':
          e.preventDefault();
          this.search.focus();
          break;
        case 'f':
        case 'F':
          view.camera.fit();
          break;
        case 'h':
        case 'H':
          view.focusClass(1.3);
          break;
        case 's':
        case 'S':
          this.summary.toggle();
          break;
        case 'b':
        case 'B':
          e.preventDefault(); // or the letter lands in the name box as it takes focus
          this.builds.toggle();
          break;
        case 'c':
        case 'C':
          this.picker.open('class');
          break;
        case 'l':
        case 'L':
          this.loadout.toggle();
          break;
        case '[':
          this.stages.step(-1);
          break;
        case ']':
          this.stages.step(1);
          break;
        case '?':
          this.help.classList.toggle('open');
          break;
        case '+':
        case '=':
          view.camera.zoomBy(1.5);
          break;
        case '-':
        case '_':
          view.camera.zoomBy(1 / 1.5);
          break;
        case 'ArrowLeft':
          view.camera.flyTo(view.camera.x - pan, view.camera.y, view.camera.zoom, 0.35, 'power2.out');
          break;
        case 'ArrowRight':
          view.camera.flyTo(view.camera.x + pan, view.camera.y, view.camera.zoom, 0.35, 'power2.out');
          break;
        case 'ArrowUp':
          view.camera.flyTo(view.camera.x, view.camera.y - pan, view.camera.zoom, 0.35, 'power2.out');
          break;
        case 'ArrowDown':
          view.camera.flyTo(view.camera.x, view.camera.y + pan, view.camera.zoom, 0.35, 'power2.out');
          break;
      }
    });
  }
}
