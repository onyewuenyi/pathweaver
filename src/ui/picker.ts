import type { ClassInfo } from '../data/model';
import { themeFor } from '../theme';
import type { Ctx } from './context';
import { animate, stagger } from 'motion';
import { focusWhenShown, h, svg, trapTab } from './dom';
import { depth, still, type Depth } from './fx';
import { ICONS } from './icons';
import { thumbImg } from './sprites';

const ORDER = ['Warrior', 'Mercenary', 'Ranger', 'Huntress', 'Monk', 'Sorceress', 'Witch', 'Druid', 'Duelist', 'Shadow', 'Marauder', 'Templar'];

/** Full-screen class and ascendancy chooser, floating over the live tree. */
export class ClassPicker {
  readonly el: HTMLElement;
  private inner: HTMLElement;
  isOpen = false;
  /** Called with a class name while a card is hovered so the scene can preview its colours. */
  onPreview: (className: string | null) => void = () => {};
  onClose: (changed: boolean) => void = () => {};
  onOpen: () => void = () => {};
  /** "Paste a build" was pressed. */
  onPaste: () => void = () => {};
  private changed = false;
  /** The cards on screen and the depth each was given, so a choice can play out across all of them. */
  private cards: { el: HTMLElement; fx: Depth }[] = [];
  private busy = false;

  constructor(private ctx: Ctx) {
    this.inner = h('div', { class: 'picker-inner' });
    this.el = h('div', { class: 'picker', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose a class', tabindex: '-1' }, this.inner);
    this.el.addEventListener('pointerdown', (e) => {
      if (e.target === this.el && ctx.build.cls) this.close();
    });
    ctx.root.append(this.el);
    trapTab(this.el, () => this.isOpen);
  }

  open(step: 'class' | 'asc' = 'class') {
    this.isOpen = true;
    this.changed = false;
    this.onOpen();
    if (step === 'asc' && this.ctx.build.cls?.ascendancies.length) this.renderAscendancies(this.ctx.build.cls);
    else this.renderClasses();
    this.el.classList.add('open');
    // start on the current class, so the keyboard begins inside the picker; with none chosen yet the
    // picker itself takes focus, so no card looks picked before the reader has picked one
    focusWhenShown(() => this.inner.querySelector<HTMLElement>('.current') ?? this.el);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.classList.remove('open');
    this.onPreview(null);
    this.onClose(this.changed);
    // the cards go on fading with the picker, so their effects are released once it has gone
    const gone = this.cards;
    this.cards = [];
    setTimeout(() => gone.forEach((c) => c.fx.dispose()), 700);
  }

  /** Give the freshly drawn cards depth and play them in, with the heading settling above them. */
  private stage(cards: HTMLElement[], max: number) {
    this.cards.forEach((c) => c.fx.dispose());
    this.cards = cards.map((el) => ({ el, fx: depth(el, { max, lift: 7 }) }));
    this.busy = false;
    if (still()) return;
    const head = [...this.inner.querySelectorAll<HTMLElement>(':scope > .eyebrow, :scope > h1, :scope > .lede')];
    animate(head, { opacity: [0, 1], y: [14, 0] }, { duration: 0.55, ease: [0.2, 0.7, 0.2, 1], delay: stagger(0.07) });
    const foot = this.inner.querySelector<HTMLElement>(':scope > .picker-foot');
    if (foot) animate(foot, { opacity: [0, 1] }, { duration: 0.5, delay: 0.25 + cards.length * 0.04 });
    this.cards.forEach((c, i) => c.fx.enter(0.08 + i * 0.04));
  }

  /** A choice was made: the chosen card comes forward, the others step back, then `next` runs. */
  private async choose(el: HTMLElement, next: () => void) {
    if (this.busy) return;
    this.busy = true;
    // the words go with the cards, so nothing is left hanging over the tree as it arrives
    if (!still()) animate([...this.inner.querySelectorAll<HTMLElement>(':scope > .eyebrow, :scope > h1, :scope > .lede, :scope > .picker-foot')], { opacity: 0 }, { duration: 0.28, ease: 'easeIn' });
    await Promise.all(this.cards.map((c) => c.fx.leave(c.el === el)));
    next();
  }

  private renderClasses() {
    const { model, build } = this.ctx;
    const lede = h('p', { class: 'lede' }, 'Every class shares one tree. Your choice decides where on it you begin.');
    const defaultLede = lede.textContent!;
    const classes = [...model.classes].sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name));
    const grid = h(
      'div',
      { class: 'class-grid' },
      classes.map((c, i) => {
        const theme = themeFor(c.name);
        const max = Math.max(c.attrs.str, c.attrs.dex, c.attrs.int);
        const pip = (v: number, colour: string) => h('i', { style: { height: `${4 + (v / max) * 12}px` }, '--c': `var(--${colour})` });
        const card = h(
          'button',
          {
            class: `class-card${build.classIndex === c.index ? ' current' : ''}`,
            'aria-label': `${c.name}${build.classIndex === c.index ? ' (current)' : ''}: ${c.ascendancies.length ? `ascendancies ${c.ascendancies.map((a) => a.name).join(', ')}` : 'no ascendancies yet'}`,
            '--c': theme.accent,
            '--i': i,
            onclick: (e: MouseEvent) => this.chooseClass(c, e.currentTarget as HTMLElement),
            onpointerenter: () => {
              lede.textContent = theme.blurb || defaultLede;
              this.onPreview(c.name);
            },
            onpointerleave: () => {
              lede.textContent = defaultLede;
              this.onPreview(null);
            },
          },
          h('div', { class: 'art' }, c.name[0], thumbImg(c.name, 0)),
          h('i', { class: 'card-glare', 'aria-hidden': 'true' }),
          h('div', { class: 'c-name' }, c.name),
          h('div', { class: 'pips', title: `Strength ${c.attrs.str} · Dexterity ${c.attrs.dex} · Intelligence ${c.attrs.int}` }, pip(c.attrs.str, 'str'), pip(c.attrs.dex, 'dex'), pip(c.attrs.int, 'int')),
          h('div', { class: 'c-asc' }, c.ascendancies.length ? c.ascendancies.map((a) => a.name).join(' · ') : 'No ascendancies yet'),
        );
        return card;
      }),
    );
    const used = build.pointsUsed();
    const spent = used.main + used.asc;
    this.inner.replaceChildren(
      h('div', { class: 'eyebrow' }, 'Path of Exile 2 · Passive Tree'),
      h('h1', null, 'Choose your path'),
      lede,
      grid,
      h(
        'div',
        { class: 'picker-foot' },
        build.cls ? h('button', { class: 'link-btn', onclick: () => this.close() }, 'Keep current build') : null,
        // someone arriving with a build made elsewhere should not have to rebuild it by hand
        h('button', { class: 'link-btn picker-paste', title: 'A Pathweaver or poe2db link, or a Path of Building code. Pasting anywhere on the page does the same.', onclick: () => this.onPaste() }, svg(ICONS.paste), 'Paste a build'),
        build.cls ? null : h('p', { class: 'picker-note' }, 'Already planned one? Paste a Pathweaver or poe2db link, or a Path of Building code.'),
        build.cls ? null : h('p', { class: 'picker-note faint' }, 'Fan-made planner · not affiliated with Grinding Gear Games'),
        // say what a switch costs before it is made, not only after
        spent > 0 ? h('p', { class: 'picker-note' }, `Another class starts a fresh tree. Your ${spent} allocated point${spent === 1 ? '' : 's'} can be restored straight afterwards.`) : null,
      ),
    );
    this.stage([...grid.children] as HTMLElement[], 10);
  }

  private chooseClass(c: ClassInfo, card: HTMLElement) {
    const { build } = this.ctx;
    if (this.busy) return;
    if (build.classIndex !== c.index) {
      build.setClass(c.index);
      this.changed = true;
    }
    void this.choose(card, () => (c.ascendancies.length ? this.renderAscendancies(c) : this.close()));
  }

  private renderAscendancies(c: ClassInfo) {
    const { build } = this.ctx;
    const theme = themeFor(c.name);
    this.onPreview(c.name);
    const grid = h(
      'div',
      { class: 'asc-grid' },
      c.ascendancies.map((a, i) =>
        h(
          'button',
          {
            class: `asc-card${build.ascId === a.id ? ' current' : ''}`,
            'aria-label': `${a.name}${build.ascId === a.id ? ' (current)' : ''}`,
            '--c': a.colour,
            '--i': i * 2,
            onclick: (e: MouseEvent) => {
              if (this.busy) return;
              if (build.ascId !== a.id) {
                build.setAscendancy(a.id);
                this.changed = true;
              }
              void this.choose(e.currentTarget as HTMLElement, () => this.close());
            },
          },
          h('div', { class: 'art' }, thumbImg(c.name, a.artIndex)),
          h('i', { class: 'card-glare', 'aria-hidden': 'true' }),
          h('div', { class: 'a-name' }, a.name),
          h('div', { class: 'a-flavour' }, a.flavour),
        ),
      ),
    );
    const back = h('button', { class: 'link-btn', style: { display: 'inline-flex', alignItems: 'center', gap: '4px' }, onclick: () => this.renderClasses() });
    const chev = svg(ICONS.back);
    chev.setAttribute('width', '14');
    chev.setAttribute('height', '14');
    back.append(chev, 'All classes');
    this.inner.replaceChildren(
      h('div', { class: 'eyebrow', style: { color: theme.accent } }, c.name),
      h('h1', null, 'Choose your ascendancy'),
      h('p', { class: 'lede' }, 'An ascendancy adds its own small tree at the heart of the hub. You can change it at any time.'),
      grid,
      h(
        'div',
        { class: 'picker-foot' },
        back,
        h(
          'button',
          {
            class: 'link-btn',
            onclick: () => {
              if (build.ascId) {
                build.setAscendancy(null);
                this.changed = true;
              }
              this.close();
            },
          },
          'Decide later',
        ),
      ),
    );
    this.stage([...grid.children] as HTMLElement[], 7);
  }
}
