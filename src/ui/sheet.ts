import gsap from 'gsap';
import { Catalog, GEM_COLOUR, gemName, itemName } from '../data/catalog';
import { toPoe2dbUrl } from '../state/codes';
import { gemGrade, isEmptyLoadout, SLOTS, type SlotId } from '../state/loadout';
import type { UniqueItem } from '../data/catalog';
import { markup } from './markup';
import { themeFor } from '../theme';
import { buildCard } from './card';
import type { Ctx } from './context';
import { focusWhenShown, h, svg, trapTab } from './dom';
import { ICONS } from './icons';
import { art, gemArt, gemBadge, gemTip, hideItemTip, paperDoll } from './loadout';
import { classThumb, skillIcon } from './sprites';

/**
 * The build as a reader sees it: one page with the character, its skills and supports, its gear,
 * the keystones and notables it takes, and its notes. This is what a shared link opens on, and
 * where the link is copied from.
 */
export class BuildSheet {
  readonly el: HTMLElement;
  isOpen = false;
  onEditLoadout: (tab?: 'skills' | 'gear' | 'notes') => void = () => {};
  /** Open the loadout on one piece of equipment. */
  onOpenSlot: (slot: SlotId) => void = () => {};
  private panel = h('div', { class: 'sheet-panel glass', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Build sheet', tabindex: '-1' });

  constructor(private ctx: Ctx) {
    this.el = h('div', { class: 'sheet' }, this.panel);
    trapTab(this.panel, () => this.isOpen);
    this.el.addEventListener('pointerdown', (e) => {
      if (e.target === this.el) this.toggle(false);
    });
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.toggle(false);
    });
    ctx.root.append(this.el);
    ctx.build.on(() => this.isOpen && this.render());
  }

  toggle(open = !this.isOpen) {
    if (open === this.isOpen) return;
    this.isOpen = open;
    this.el.classList.toggle('open', open);
    if (!open) hideItemTip();
    if (open) {
      this.render();
      void Catalog.load().then(() => this.isOpen && this.render());
      gsap.fromTo(this.panel, { opacity: 0, y: 18, scale: 0.98 }, { opacity: 1, y: 0, scale: 1, duration: 0.45, ease: 'power3.out' });
      focusWhenShown(() => this.panel.querySelector<HTMLButtonElement>('.sh-copy:not([disabled])') ?? this.panel);
    }
  }

  /** The build as Markdown, on the clipboard. */
  copyText() {
    if (!this.ctx.build.cls) return this.ctx.toast('Choose a class first');
    return this.copy(this.asText(), 'Build copied as text');
  }

  async saveImage(btn?: HTMLButtonElement) {
    const { build, model } = this.ctx;
    if (!build.cls) return this.ctx.toast('Choose a class first');
    const label = btn?.textContent;
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Drawing…';
    }
    const blob = await buildCard(model, build);
    if (btn) {
      btn.disabled = false;
      btn.textContent = label!;
    }
    if (!blob) {
      this.ctx.toast('The picture could not be drawn');
      return;
    }
    const name = (build.loadout.name || `${build.asc?.name ?? build.cls?.name ?? 'pathweaver'} build`).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'build';
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `${name}.png` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    this.ctx.toast('Build image saved');
  }

  private async copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      this.ctx.toast(done);
    } catch {
      this.ctx.toast('Copy the address bar to share this build');
    }
  }

  /** The build as Markdown, for a forum post or a chat message, with the link at the end. */
  private asText(): string {
    const { build, model } = this.ctx;
    const l = build.loadout;
    const c = build.cls;
    const cat = Catalog.peek();
    const plain = (t: string) => t.replace(/\[([^\]|]+\|)?([^\]]+)\]/g, '$2');
    const used = build.pointsUsed();
    const out: string[] = [];
    out.push(`**${l.name || `${build.asc?.name ?? c?.name ?? ''} build`}**`);
    out.push(`Level ${l.level} ${c?.name ?? ''}${build.asc ? ` · ${build.asc.name}` : ''} · ${used.main} passive, ${used.asc} ascendancy points`);
    if (l.skills.length) {
      out.push('', '**Skills**');
      for (const s of l.skills) {
        const g = gemName(s.gem, cat?.gems.get(s.gem));
        const sup = s.supports.map((id) => gemName(id, cat?.gems.get(id)));
        out.push(`- ${g}${gemGrade(s) ? ` (${gemGrade(s)})` : ''}${sup.length ? ` + ${sup.join(', ')}` : ''}`);
      }
    }
    const gear = SLOTS.filter((s) => l.gear[s.id]);
    if (gear.length) {
      out.push('', '**Gear**');
      for (const slot of gear) {
        const it = l.gear[slot.id]!;
        const item = cat?.item(it.kind, it.id);
        const mods = it.mods.filter((m) => m.trim());
        out.push(`- ${slot.label}: ${itemName(it, item)}${it.kind === 'unique' ? ' (unique)' : ''}${mods.length ? ` — ${mods.map(plain).join('; ')}` : ''}`);
      }
    }
    const jewels = [...build.allocated].filter((id) => model.nodes.get(id)!.kind === 'jewel' && l.jewels[id]).map((id) => l.jewels[id]);
    if (jewels.length) {
      out.push('', '**Jewels**');
      for (const j of jewels) {
        const mods = j.mods.filter((m) => m.trim());
        out.push(`- ${itemName(j, cat?.item(j.kind, j.id))}${j.kind === 'unique' ? ' (unique)' : ''}${mods.length ? ` — ${mods.map(plain).join('; ')}` : ''}`);
      }
    }
    const keys = [...build.allocated].map((id) => model.nodes.get(id)!).filter((n) => n.kind === 'keystone');
    const asc = [...build.allocated].map((id) => model.nodes.get(id)!).filter((n) => n.ascendancy && n.kind === 'notable');
    if (keys.length || asc.length) out.push('');
    if (keys.length) out.push(`**Keystones:** ${keys.map((n) => build.view(n).name).join(', ')}  `);
    if (asc.length) out.push(`**Ascendancy:** ${asc.map((n) => build.view(n).name).join(', ')}`);
    if (l.stages.length) {
      out.push('', '**Stages**');
      l.stages.forEach((st, i) => {
        out.push(`${i + 1}. ${st.name}: level ${i === l.stage ? l.level : st.level}, ${build.stagePoints(i)} points${st.notes.trim() ? ` — ${st.notes.trim().replace(/\s*\n\s*/g, '; ')}` : ''}`);
      });
    }
    if (l.notes.trim()) out.push('', l.notes.trim());
    out.push('', location.href);
    return out.join('\n');
  }

  /** Draw the sheet; a control that had focus is focused again in the new drawing (matched by class and text). */
  private render() {
    const at = document.activeElement as HTMLElement | null;
    const had = at && this.panel.contains(at) && at !== this.panel ? { cls: at.className, text: at.textContent } : null;
    this.draw();
    if (had && !this.panel.contains(document.activeElement))
      [...this.panel.querySelectorAll<HTMLElement>('button, a[href], input, textarea')].find((x) => x.className === had.cls && x.textContent === had.text)?.focus({ preventScroll: true });
  }

  private draw() {
    const { build, model, view } = this.ctx;
    const l = build.loadout;
    const c = build.cls;
    const cat = Catalog.peek();
    const used = build.pointsUsed();
    const total = build.pointsTotal();
    const title = l.name || (c ? `${build.asc?.name ?? c.name} build` : 'An empty build');

    const portrait = h('div', { class: 'sh-portrait' });
    if (c) {
      void classThumb(c.name, build.asc?.artIndex ?? 0, 640).then((url) => {
        if (!url) return;
        portrait.style.backgroundImage = `url(${url})`;
        portrait.closest<HTMLElement>('.sh-hero')?.style.setProperty('--hero-art', `url(${url})`);
      });
    }

    const stat = (value: string | number, label: string) => h('div', { class: 'sh-stat' }, h('b', null, value), h('span', null, label));
    const hero = h(
      'header',
      { class: 'sh-hero', '--c': themeFor(c?.name).accent },
      portrait,
      h(
        'div',
        { class: 'sh-who' },
        h('h2', null, title),
        h('p', null, c ? `Level ${l.level} ${c.name}${build.asc ? ` · ${build.asc.name}` : ''}${l.stages.length ? ` · showing ${l.stages[l.stage].name}` : ''}` : 'Choose a class to begin'),
        h(
          'div',
          { class: 'sh-stats' },
          stat(`${used.main}/${total.main}`, 'passives'),
          stat(`${used.asc}/${total.asc}`, 'ascendancy'),
          stat(l.skills.length, l.skills.length === 1 ? 'skill' : 'skills'),
          stat(Object.keys(l.gear).length, 'items'),
        ),
      ),
      h('button', { class: 'cx-btn sh-close', 'aria-label': 'Close', title: 'Close  Esc', onclick: () => this.toggle(false) }, svg(ICONS.close)),
    );

    // ---- skills
    const skills = l.skills.length
      ? h(
          'div',
          { class: 'sh-skills' },
          l.skills.map((s) => {
            const g = cat?.gems.get(s.gem);
            return h(
              'div',
              { class: 'sh-skill', '--c': g ? GEM_COLOUR[g.c] : 'var(--line-strong)' },
              (() => {
                const a = h('span', { class: 'sh-gem' }, gemArt(g, s.gem), gemBadge(s));
                gemTip(a, g, gemGrade(s));
                return a;
              })(),
              h(
                'div',
                null,
                h('b', null, gemName(s.gem, g), gemGrade(s) ? h('em', { class: 'sh-grade' }, gemGrade(s)) : null),
                h(
                  'div',
                  { class: 'sh-sups' },
                  s.supports.length
                    ? s.supports.map((id) => {
                        const sg = cat?.gems.get(id);
                        const chip = h('span', { class: 'sh-sup', '--c': sg ? GEM_COLOUR[sg.c] : 'var(--line-strong)' }, gemArt(sg, id, 'sup-art'), gemName(id, sg));
                        gemTip(chip, sg);
                        return chip;
                      })
                    : h('span', { class: 'sh-none' }, 'No supports'),
                ),
              ),
            );
          }),
        )
      : this.empty('No skills listed yet', 'skills');

    // ---- gear: the paper doll, read-only; a slot opens the loadout on that item
    const filled = SLOTS.filter((s) => l.gear[s.id]);
    let set: 'I' | 'II' = 'I';
    const dollBox = h('div', { class: 'sh-doll doll-wrap' });
    const drawDoll = () =>
      dollBox.replaceChildren(
        paperDoll({
          build,
          cat,
          readOnly: true,
          weaponSet: set,
          onSet: (v) => ((set = v), drawDoll()),
          onSlot: (slot) => (this.toggle(false), this.onOpenSlot(slot)),
        }),
      );
    drawDoll();
    if (c) void classThumb(c.name, build.asc?.artIndex ?? 0, 640).then((u) => u && dollBox.style.setProperty('--lm-art', `url(${u})`));
    const gear = filled.length ? dollBox : this.empty('No gear listed yet', 'gear');

    // ---- the tree's big picks, each a way back to it on the tree
    const picks = [...build.allocated]
      .map((id) => model.nodes.get(id)!)
      .filter((n) => n.kind === 'keystone' || n.kind === 'notable')
      .sort((a, b) => Number(b.kind === 'keystone') - Number(a.kind === 'keystone') || Number(!!b.ascendancy) - Number(!!a.ascendancy) || a.name.localeCompare(b.name));
    const tree = picks.length
      ? h(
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
        )
      : h('p', { class: 'sh-none' }, 'No notables or keystones taken yet.');

    const section = (label: string, body: HTMLElement, extra?: HTMLElement | null) => h('section', { class: 'sh-section' }, h('h3', null, label, extra ?? null), body);
    const poe2db = toPoe2dbUrl(build);

    this.panel.replaceChildren(
      hero,
      h(
        'div',
        { class: 'sh-body' },
        h('div', { class: 'sh-col' }, section('Equipment', gear), this.jewels()),
        h(
          'div',
          { class: 'sh-col' },
          section('Skills', skills),
          l.stages.length
            ? section(
                'Stages',
                h(
                  'div',
                  { class: 'sh-stages' },
                  l.stages.map((st, i) =>
                    h(
                      'button',
                      { class: `sh-stage${i === l.stage ? ' on' : ''}`, onclick: () => i !== l.stage && build.switchStage(i) },
                      h('span', null, String(i + 1)),
                      h('b', null, st.name),
                      h('small', null, `level ${i === l.stage ? l.level : st.level} · ${build.stagePoints(i)} points`),
                      st.notes.trim() ? h('p', { class: 'sh-stage-notes' }, st.notes.trim()) : null,
                    ),
                  ),
                ),
              )
            : null,
          section(l.stages.length ? `Keystones & notables · ${l.stages[l.stage].name}` : 'Keystones & notables', tree),
          l.notes ? section('Notes', h('p', { class: 'sh-notes' }, l.notes)) : null,
        ),
      ),
      h(
        'footer',
        { class: 'sh-foot' },
        h('p', null, isEmptyLoadout(l) ? 'The link holds the tree. Add skills, gear and notes in the loadout and they travel with it.' : 'The link holds all of it: tree, stages, skills, gear, jewels and notes. Nothing is stored on a server.'),
        h(
          'div',
          { class: 'sh-actions' },
          poe2db ? h('button', { class: 'sh-btn', title: 'The passive tree only, as a poe2db.tw link', onclick: () => this.copy(poe2db, 'poe2db tree link copied') }, 'Copy poe2db link') : null,
          h('button', { class: 'sh-btn', title: 'Markdown with the link, for a forum post or a chat message', disabled: !c, onclick: () => this.copy(this.asText(), 'Build copied as text') }, 'Copy as text'),
          h('button', { class: 'sh-btn', title: 'A 1200×630 picture of the build, for Discord, Reddit or a video thumbnail', disabled: !c, onclick: (e: MouseEvent) => this.saveImage(e.currentTarget as HTMLButtonElement) }, 'Save image'),
          h('button', { class: 'sh-btn', onclick: () => (this.toggle(false), this.onEditLoadout()) }, 'Edit loadout'),
          h('button', { class: 'sh-btn primary sh-copy', disabled: !c, onclick: () => this.copy(location.href, 'Share link copied to clipboard') }, svg(ICONS.link), 'Copy share link'),
        ),
      ),
    );
  }

  /** Jewels in the sockets the tree takes; none, no section. */
  private jewels(): HTMLElement | null {
    const { build, model, view } = this.ctx;
    const cat = Catalog.peek();
    const rows = [...build.allocated]
      .map((id) => model.nodes.get(id)!)
      .filter((n) => n.kind === 'jewel' && build.loadout.jewels[n.id])
      .map((n) => {
        const it = build.loadout.jewels[n.id];
        const item = cat?.item(it.kind, it.id);
        const mods = [...((it.kind === 'unique' && (item as UniqueItem | undefined)?.m) || []), ...it.mods.filter((m) => m.trim())];
        return h(
          'div',
          { class: `sh-item${it.kind === 'unique' ? ' unique' : ''}` },
          art(item?.i ?? '', itemName(it, item), 'item-art'),
          h(
            'div',
            null,
            h(
              'button',
              {
                class: 'sh-socket-link',
                title: 'Show the socket on the tree',
                onclick: () => {
                  this.toggle(false);
                  view.flyToNode(n, Math.max(view.camera.zoom, 0.6));
                  this.ctx.inspect({ type: 'node', node: n });
                },
              },
              'Jewel · on the tree',
            ),
            h('b', null, itemName(it, item)),
            mods.length ? h('ul', { class: 'sh-umods' }, mods.map((m) => h('li', null, markup(m, this.ctx.codex, { interactive: false })))) : null,
          ),
        );
      });
    if (!rows.length) return null;
    return h('section', { class: 'sh-section' }, h('h3', null, 'Jewels'), h('div', { class: 'sh-gear sh-jewels' }, rows));
  }

  private empty(text: string, tab: 'skills' | 'gear'): HTMLElement {
    return h('div', { class: 'sh-empty' }, text, h('button', { onclick: () => (this.toggle(false), this.onEditLoadout(tab)) }, tab === 'skills' ? 'Add skills' : 'Add gear'));
  }
}
