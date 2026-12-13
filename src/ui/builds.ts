import gsap from 'gsap';
import { Build } from '../state/build';
import { Catalog } from '../data/catalog';
import { importCode } from '../state/codes';
import { fromPob, isPobSiteLink, looksLikePob } from '../state/pob';
import type { Ctx } from './context';
import { h, svg } from './dom';
import { ICONS } from './icons';

interface Saved {
  id: string;
  name: string;
  code: string;
  cls: string;
  asc: string;
  points: number;
  at: number;
}

const KEY = 'pathweaver:builds';

function ago(t: number): string {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / (60 * 24));
  return d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(t).toLocaleDateString();
}

/**
 * Named builds kept in this browser. A build is its share code, so saving is cheap and a saved
 * build loads exactly as a shared link would. Loading can be undone.
 */
export class Builds {
  readonly el: HTMLElement;
  isOpen = false;
  onToggle: (open: boolean) => void = () => {};
  /** Compare a saved build with the one on screen. */
  onCompare: (name: string, code: string) => void = () => {};
  private list: Saved[] = [];
  private input = h('input', { class: 'bd-name', type: 'text', maxlength: '40', spellcheck: 'false', 'aria-label': 'Name for this build' });
  private saveBtn = h('button', { class: 'bd-save', onclick: () => this.save() }, 'Save');
  private rows = h('div', { class: 'bd-list' });
  private importIn = h('input', { class: 'bd-import-in', type: 'text', spellcheck: 'false', placeholder: 'Paste a link or code', 'aria-label': 'Link or code to import' });

  constructor(private ctx: Ctx) {
    this.el = h(
      'div',
      { class: 'builds glass', role: 'dialog', 'aria-label': 'Saved builds' },
      h('h3', null, 'Saved builds'),
      h('div', { class: 'bd-new' }, this.input, this.saveBtn),
      this.rows,
      h(
        'div',
        { class: 'bd-import' },
        h('h4', null, 'Import'),
        h('div', { class: 'bd-new' }, this.importIn, h('button', { class: 'bd-open', onclick: () => this.importLink() }, 'Open')),
        h('p', { class: 'bd-hint' }, 'A Pathweaver or poe2db link, or a Path of Building code. Pasting one anywhere on the page opens it too.'),
      ),
    );
    this.importIn.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') this.importLink();
      if (e.key === 'Escape') this.toggle(false);
    });
    this.importIn.addEventListener('paste', () => setTimeout(() => this.importLink(true), 0));

    ctx.root.append(this.el);
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      if (Array.isArray(raw)) this.list = raw.filter((b) => b && typeof b.code === 'string' && typeof b.name === 'string');
    } catch {
      this.list = [];
    }
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing a name must not trigger the planner's shortcuts
      if (e.key === 'Enter') this.save();
      if (e.key === 'Escape') this.toggle(false);
    });
    this.input.addEventListener('input', () => this.syncSave());
    // a click anywhere else puts it away
    document.addEventListener('pointerdown', (e) => {
      if (this.isOpen && !this.el.contains(e.target as Node) && !(e.target as HTMLElement).closest('[data-builds-toggle], .toast')) this.toggle(false);
    });
    ctx.build.on(() => this.isOpen && this.render());
  }

  /**
   * Keep a build that is about to be replaced from outside (a shared link was opened), unless it
   * is empty or already saved. Returns whether there was anything worth keeping.
   */
  stash(code: string): boolean {
    const b = new Build(this.ctx.model);
    if (!b.decode(code) || !b.cls) return false;
    const used = b.pointsUsed();
    if (used.main + used.asc === 0) return false;
    if (this.list.some((s) => s.code === code)) return true;
    const entry: Saved = { id: 'previous', name: 'My previous build', code, cls: b.cls.name, asc: b.asc?.name ?? '', points: used.main + used.asc, at: Date.now() };
    this.list = [entry, ...this.list.filter((s) => s.id !== 'previous')];
    this.persist();
    if (this.isOpen) this.render();
    return true;
  }

  /** The saved build that matches what is on the tree right now, if any. */
  get current(): Saved | undefined {
    const code = this.ctx.build.encode();
    return code ? this.list.find((b) => b.code === code) : undefined;
  }

  toggle(open = !this.isOpen) {
    if (open === this.isOpen) return;
    this.isOpen = open;
    this.el.classList.toggle('open', open);
    if (open) {
      this.render();
      // Carry on under the same name only while it is plainly the same build being worked on.
      // After a change of class the box starts empty, so a save makes a new entry, not an overwrite.
      const active = this.active;
      this.input.value = this.current?.name ?? (active && active.cls === this.ctx.build.cls?.name ? active.name : '');
      this.syncSave();
      gsap.fromTo(this.el, { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: 0.22, ease: 'power2.out' });
      if (!matchMedia('(pointer: coarse)').matches) this.input.focus();
    }
    this.onToggle(open);
  }

  /** The saved build last loaded or saved: the one further edits most likely belong to. */
  private activeId = '';
  private get active(): Saved | undefined {
    return this.list.find((b) => b.id === this.activeId);
  }

  private suggestion(): string {
    const { build } = this.ctx;
    if (!build.cls) return '';
    const base = build.loadout.name || build.asc?.name || build.cls.name;
    let name = base;
    for (let i = 2; this.list.some((b) => b.name.toLowerCase() === name.toLowerCase()); i++) name = `${base} ${i}`;
    return name;
  }

  private syncSave() {
    const { build } = this.ctx;
    const name = this.input.value.trim() || this.suggestion();
    const same = this.list.find((b) => b.name.toLowerCase() === name.toLowerCase());
    this.input.placeholder = this.suggestion() || 'Choose a class first';
    this.saveBtn.disabled = !build.cls || (!!same && same.code === build.encode());
    this.saveBtn.textContent = same ? (same.code === build.encode() ? 'Saved' : 'Update') : 'Save';
  }

  private persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.list));
    } catch {
      this.ctx.toast('This browser would not store the build');
    }
  }

  private save() {
    const { build } = this.ctx;
    if (!build.cls) return;
    const name = this.input.value.trim() || this.suggestion();
    const used = build.pointsUsed();
    const entry: Saved = { id: '', name, code: build.encode(), cls: build.cls.name, asc: build.asc?.name ?? '', points: used.main + used.asc, at: Date.now() };
    const i = this.list.findIndex((b) => b.name.toLowerCase() === name.toLowerCase());
    const old = i >= 0 ? this.list[i] : null;
    if (old) {
      if (old.code === entry.code) return;
      entry.id = old.id;
      this.list.splice(i, 1);
    } else entry.id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.list.unshift(entry);
    this.activeId = entry.id;
    this.persist();
    this.input.value = name;
    this.render();
    if (!old) return this.ctx.toast(`Saved “${name}”`);
    // replacing a saved build is the one thing here that loses work, so it can be taken back
    this.ctx.toast(`Updated “${name}”`, {
      label: 'Undo',
      run: () => {
        const at = this.list.indexOf(entry);
        if (at >= 0) this.list.splice(at, 1, old);
        else this.list.unshift(old);
        this.persist();
        this.render();
      },
    });
  }

  /** Whether text is something `importText` would open (or explain), not a search or a sentence. */
  isBuild(text: string): boolean {
    return looksLikePob(text) || isPobSiteLink(text) || !!importCode(this.ctx.model, text, this.ctx.build.loadout);
  }

  /** Open what is in the import box. */
  private importLink(quiet = false) {
    void this.importText(this.importIn.value, quiet).then((ok) => ok && (this.importIn.value = ''));
  }

  /**
   * Open a pasted build: a Pathweaver link, a poe2db tree (which keeps the current loadout), or
   * a Path of Building code (tree, skills, gear and notes). `quiet` says nothing when the text
   * is not a build at all, for pastes that may be anything.
   */
  async importText(text: string, quiet = false): Promise<boolean> {
    const { build, model, view } = this.ctx;
    const undo = { label: 'Undo', run: () => build.undo() };
    const got = importCode(model, text, build.loadout);
    if (got) {
      if (!build.load(got.code)) return this.ctx.toast('That build could not be read'), false;
      this.toggle(false);
      view.focusClass(1.3);
      const used = build.pointsUsed();
      this.ctx.toast(`Opened a ${got.source === 'poe2db' ? `poe2db tree · ${used.main + used.asc} points` : 'shared build'}`, undo);
      return true;
    }
    if (isPobSiteLink(text)) return this.ctx.toast('That link leads to a Path of Building build. Paste the build’s code instead: the site has a Copy button'), false;
    if (!looksLikePob(text)) {
      if (!quiet && text.trim()) this.ctx.toast('No build in that. It reads a Pathweaver or poe2db link, or a Path of Building code');
      return false;
    }
    const pob = fromPob(model, await Catalog.load(), text);
    if (pob === 'not-pob') {
      if (!quiet) this.ctx.toast('That code could not be read as a Path of Building build');
      return false;
    }
    if (pob === 'poe1') return this.ctx.toast('That is a Path of Exile 1 build: this planner is for Path of Exile 2'), false;
    if (pob === 'class') return this.ctx.toast('That build is for a class this tree does not have'), false;
    if (!build.load(pob.code)) return this.ctx.toast('That build could not be read'), false;
    this.toggle(false);
    view.focusClass(1.3);
    const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
    const parts = [n(pob.points, 'point'), pob.skills ? n(pob.skills, 'skill') : '', pob.items ? n(pob.items, 'item') : '', pob.stages ? n(pob.stages, 'stage') : ''].filter(Boolean);
    this.ctx.toast(`Opened a Path of Building build · ${parts.join(', ')}`, undo);
    // say what did not come across, by name while the list is short enough to read
    const some = (list: string[]) => (list.length <= 3 ? list.join(', ') : `${list.slice(0, 2).join(', ')} and ${list.length - 2} more`);
    const gaps = [pob.missed.length ? `left out ${some(pob.missed)}` : '', pob.asBase.length ? `kept ${some(pob.asBase)} as ${pob.asBase.length === 1 ? 'its' : 'their'} base type` : ''].filter(Boolean);
    if (gaps.length) setTimeout(() => this.ctx.toast(`Not in this planner’s data: ${gaps.join('; ')}`, { label: 'OK', hold: 9, run: () => {} }), 600);
    return true;
  }

  /**
   * Open the build on the clipboard (a button's job where there is no keyboard to paste with).
   * A browser may refuse to hand the clipboard over; pasting on the page still works then.
   */
  async pasteFromClipboard() {
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return this.ctx.toast('The browser kept the clipboard to itself: paste on this page instead (Ctrl or ⌘ + V)');
    }
    if (!text.trim()) return this.ctx.toast('The clipboard is empty: copy a build’s link or code first');
    await this.importText(text);
  }

  private load(b: Saved) {
    const { build, view } = this.ctx;
    if (b.code === build.encode()) return this.toggle(false);
    if (!build.load(b.code)) return this.ctx.toast('That build could not be read');
    this.activeId = b.id;
    this.toggle(false);
    view.focusClass(1.3);
    this.ctx.toast(`Loaded “${b.name}”`, { label: 'Undo', run: () => build.undo() });
  }

  private remove(b: Saved) {
    const at = this.list.indexOf(b);
    if (at < 0) return;
    this.list.splice(at, 1);
    this.persist();
    this.render();
    this.ctx.toast(`Deleted “${b.name}”`, {
      label: 'Undo',
      run: () => {
        this.list.splice(Math.min(at, this.list.length), 0, b);
        this.persist();
        this.render();
      },
    });
  }

  private render() {
    const now = this.ctx.build.encode();
    this.syncSave();
    if (!this.list.length) {
      this.rows.replaceChildren(h('p', { class: 'bd-empty' }, 'Save a build to come back to it later, or to try another idea without losing this one. Builds are kept in this browser.'));
      return;
    }
    this.rows.replaceChildren(
      ...this.list.map((b) => {
        const on = b.code === now;
        const del = h('button', { class: 'bd-del', 'aria-label': `Delete ${b.name}`, title: 'Delete', onclick: () => this.remove(b) });
        del.append(svg(ICONS.close));
        const cmp = on
          ? null
          : h('button', { class: 'bd-cmp', 'aria-label': `Compare ${b.name} with this build`, title: 'Compare with the build on screen', onclick: () => (this.toggle(false), this.onCompare(b.name, b.code)) }, svg(ICONS.swap));
        return h(
          'div',
          { class: `bd-row${on ? ' on' : ''}` },
          h(
            'button',
            { class: 'bd-load', onclick: () => this.load(b), 'aria-current': on ? 'true' : null },
            h('b', null, b.name),
            h('span', null, [b.asc ? `${b.cls} · ${b.asc}` : b.cls, `${b.points} point${b.points === 1 ? '' : 's'}`, on ? 'on the tree now' : ago(b.at)].join(' · ')),
          ),
          h('div', { class: 'bd-tools' }, cmp, del),
        );
      }),
    );
  }
}
