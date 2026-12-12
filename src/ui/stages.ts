import { MAX_STAGES } from '../state/loadout';
import type { Ctx } from './context';
import { h, svg } from './dom';
import { ICONS } from './icons';

/**
 * A strip along the bottom edge for builds planned in stages (Act 2, level 60, endgame…). Each
 * stage is a whole tree with its own level; picking one swaps the tree on screen. With a single
 * tree it is one quiet button that starts a plan.
 */
export class StageStrip {
  readonly el = h('nav', { class: 'stages', 'aria-label': 'Tree stages' });
  private editing = -1;
  /** Hand the tree's highlight back to whoever had it (the search box). */
  onClearHighlight: () => void = () => {};
  /** Open the compare panel on another stage. */
  onCompare: (name: string, code: string) => void = () => {};

  constructor(private ctx: Ctx) {
    ctx.root.append(this.el);
    ctx.build.on(() => this.render());
    this.render();
  }

  /** Step to the previous or next stage ([ and ]). */
  step(dir: -1 | 1) {
    const { build } = this.ctx;
    const l = build.loadout;
    if (!l.stages.length) return;
    const i = Math.max(0, Math.min(l.stages.length - 1, l.stage + dir));
    if (i !== l.stage) this.go(i);
  }

  /** Resting on another stage lights what it adds to the tree on screen (or takes away). */
  private preview(i: number | null) {
    const { build, view } = this.ctx;
    if (i === null) {
      if (view.searchOwner.startsWith('stage:')) this.onClearHighlight();
      return;
    }
    const now = build.allocated;
    const then = build.stageNodes(i);
    const added = [...then].filter((id) => !now.has(id));
    const lost = [...now].filter((id) => !then.has(id));
    view.setSearch(new Set(added.length ? added : lost), `stage:${i}`);
  }

  private go(i: number) {
    this.preview(null);
    const { build, view } = this.ctx;
    const before = build.pointsUsed();
    build.switchStage(i);
    const after = build.pointsUsed();
    const diff = after.main + after.asc - (before.main + before.asc);
    const st = build.loadout.stages[i];
    const note = st.notes.trim().split('\n')[0];
    const short = note.length > 70 ? `${note.slice(0, 68).trimEnd()}…` : note;
    this.ctx.toast(`${st.name} · level ${st.level}${diff ? ` · ${diff > 0 ? '+' : ''}${diff} points` : ''}${short ? ` — ${short}` : ''}`);
    view.focusClass(1.1);
  }

  private add() {
    const { build } = this.ctx;
    const first = !build.loadout.stages.length;
    if (!build.addStage()) return;
    this.ctx.toast(first ? 'Your tree is now Stage 1; Stage 2 starts as a copy of it' : `${build.loadout.stages[build.loadout.stage].name} starts as a copy of the stage before it`, { label: 'Undo', run: () => build.undo() });
    this.editing = build.loadout.stage;
    this.render();
  }

  private remove(i: number) {
    const { build } = this.ctx;
    const name = build.loadout.stages[i].name;
    build.removeStage(i);
    this.ctx.toast(`Removed ${name}`, { label: 'Undo', run: () => build.undo() });
  }

  private diffLabel(i: number): string {
    const { build } = this.ctx;
    const d = build.stagePoints(i) - build.stagePoints(build.loadout.stage);
    return d > 0 ? `+${d}` : d < 0 ? String(d) : '';
  }

  private render() {
    const { build } = this.ctx;
    const l = build.loadout;
    this.el.classList.toggle('empty', !l.stages.length);
    if (!build.cls) {
      this.el.replaceChildren();
      return;
    }
    if (!l.stages.length) {
      this.el.replaceChildren(
        h('button', { class: 'st-plan', 'data-tip': 'Keep a tree for each point of the climb: Act 2, level 60, endgame', onclick: () => this.add() }, svg(ICONS.plus), 'Plan in stages'),
      );
      return;
    }
    const chips = l.stages.map((st, i) => {
      const on = i === l.stage;
      const level = on ? l.level : st.level;
      if (i === this.editing) {
        const input = h('input', { class: 'st-name-in', value: st.name, maxlength: '30', 'aria-label': 'Stage name', spellcheck: 'false' });
        const done = (save: boolean) => {
          if (this.editing !== i) return;
          this.editing = -1;
          if (save && input.value.trim()) build.renameStage(i, input.value.trim());
          this.render();
        };
        input.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') done(true);
          if (e.key === 'Escape') done(false);
        });
        input.addEventListener('blur', () => done(true));
        requestAnimationFrame(() => {
          input.focus();
          input.select();
        });
        return h('div', { class: 'st-chip on editing' }, input);
      }
      return h(
        'div',
        { class: `st-chip${on ? ' on' : ''}` },
        h(
          'button',
          {
            class: 'st-go',
            title: `${on ? 'Double-click to rename' : `Show ${st.name}`}${st.notes.trim() ? `\n\n${st.notes.trim()}` : ''}`,
            'aria-current': on ? 'step' : null,
            onclick: () => !on && this.go(i),
            onpointerenter: () => !on && this.preview(i),
            onpointerleave: () => this.preview(null),
            ondblclick: () => {
              this.editing = i;
              this.render();
            },
          },
          h('b', null, st.name),
          h('small', null, `Lv ${level} · ${build.stagePoints(i)} pts`, on || !this.diffLabel(i) ? null : h('em', { class: 'st-diff' }, ` ${this.diffLabel(i)}`)),
        ),
        h('button', { class: 'st-del', 'aria-label': `Remove ${st.name}`, title: 'Remove this stage', onclick: () => this.remove(i) }, svg(ICONS.close)),
        on ? null : h('button', { class: 'st-del st-cmp', 'aria-label': `Compare ${st.name} with this stage`, title: 'Compare stats with the stage on screen', onclick: () => (this.preview(null), this.onCompare(st.name, build.stageCode(i))) }, svg(ICONS.swap)),
      );
    });
    // a line between chips reads as a route from one stage to the next
    const parts: HTMLElement[] = [];
    chips.forEach((c, i) => {
      if (i) parts.push(h('i', { class: 'st-link' }));
      parts.push(c);
    });
    if (l.stages.length < MAX_STAGES) parts.push(h('button', { class: 'st-add', 'aria-label': 'Add a stage after this one', title: 'Add a stage after this one', onclick: () => this.add() }, svg(ICONS.plus)));
    this.el.replaceChildren(...parts);
  }
}
