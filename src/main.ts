import '@fontsource-variable/cinzel';
import '@fontsource-variable/inter';
import './styles.css';
import gsap from 'gsap';
import { Codex } from './data/glossary';
import { loadModel } from './data/model';
import { TreeView } from './gfx/treeView';
import { Build, type Attr } from './state/build';
import { isEmptyLoadout, SLOTS, type SlotId } from './state/loadout';
import type { Ctx } from './ui/context';
import { Hud } from './ui/hud';
import { Inspector } from './ui/inspector';
import { Minimap } from './ui/minimap';
import { ClassPicker } from './ui/picker';
import { loadSkillSheet } from './ui/sprites';
import { Summary } from './ui/summary';
import { Tooltip } from './ui/tooltip';

const STORE_KEY = 'pathweaver:build';
const TITLE = document.title;

async function boot() {
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const root = document.getElementById('ui')!;
  const loader = document.getElementById('loader');

  const [model, codex] = await Promise.all([loadModel(), Codex.load(), loadSkillSheet()]);
  const build = new Build(model);
  const view = await TreeView.create(canvas, model, build);
  // Optional extra drawn with WebGPU: a glow layer over the tree, loaded on its own so browsers
  // without WebGPU never fetch it. (The background behind the tree is deliberately quiet and is
  // drawn in background.ts; the moving WebGPU mist in gfx/aether.ts is no longer loaded.)
  if ('gpu' in navigator) {
    void import('./gfx/aura')
      .then(({ Aura }) => Aura.create(canvas))
      .then((aura) => aura && view.setAura(aura))
      .catch((err) => console.warn('[aura] not loaded', err));
  }

  let hud: Hud | null = null;
  let inspector: Inspector | null = null;
  let picker: ClassPicker | null = null;
  const ctx: Ctx = {
    model,
    build,
    view,
    codex,
    root,
    toast: (m, a) => hud?.toast(m, a),
    inspect: (target) => inspector?.open(target),
    needClass: () => {
      inspector?.close();
      picker?.open('class');
    },
  };

  const tooltip = new Tooltip(ctx);
  const pick = (picker = new ClassPicker(ctx));
  const summary = new Summary(ctx);
  hud = new Hud(ctx, pick, summary);
  const minimap = new Minimap(ctx);
  const card = (inspector = new Inspector(ctx));

  // ---- scene <-> interface wiring
  // the pinned card already describes its node, so the hover tooltip stays out of its way
  // ...and a node lit from a list (a card row, a search result) is already described there
  view.onHover = (info) => tooltip.show(pick.isOpen || info?.node === view.pinned || view.pointing ? null : info);
  view.onInspect = (node) => {
    if (pick.isOpen) return;
    if (node) card.open({ type: 'node', node });
    else card.close();
  };
  card.onAnchor = (node) => view.setPinned(node);
  card.onClearHighlight = () => hud!.search.reapply();
  summary.onClearHighlight = () => hud!.search.reapply();
  // one click can spend or free a lot of points: always leave a way straight back
  let spent = 0;
  build.on((e) => {
    const used = build.pointsUsed();
    const now = used.main + used.asc;
    const undo = { label: 'Undo', run: () => build.undo() };
    if (e.type === 'allocate' && e.nodes.length >= 8) ctx.toast(`Allocated ${e.nodes.length} nodes`, undo);
    else if (e.type === 'deallocate' && e.nodes.length >= 2) ctx.toast(`Refunded ${e.nodes.length} nodes`, undo);
    // picking another class or ascendancy quietly drops the points that belonged to the old one
    // (while the picker is up it reports once, when it closes, with the whole change undone at once)
    else if ((e.type === 'class' || e.type === 'ascendancy') && spent > now && !pick.isOpen) {
      const lost = spent - now;
      ctx.toast(`Changing ${e.type === 'class' ? 'class' : 'ascendancy'} cleared ${lost} point${lost === 1 ? '' : 's'}`, undo);
    }
    spent = now;
  });
  view.onNeedClass = () => ctx.needClass();
  let lastDenied = 0;
  view.onDenied = (n) => {
    if (n.kind === 'classStart' || n.kind === 'ascStart' || performance.now() - lastDenied < 1500) return;
    lastDenied = performance.now();
    ctx.toast(n.isMultipleChoiceOption ? 'Allocate its parent node first' : "That node can't be reached from your tree");
  };
  view.onContext = (n) => {
    if (!n.isAttribute || !build.allocated.has(n.id)) return;
    const order: Attr[] = ['str', 'dex', 'int'];
    const cur = build.attrChoice.get(n.id) ?? build.defaultAttr();
    build.setAttr(n.id, order[(order.indexOf(cur) + 1) % 3]);
  };
  view.onFrame = () => {
    tooltip.place();
    card.place();
    minimap.update();
    view.covered = pick.isOpen;
  };

  let beforePick = { code: '', spent: 0 };
  pick.onOpen = () => {
    card.close();
    beforePick = { code: build.encode(), spent };
  };
  pick.onPreview = (name) => view.previewTheme(name);
  pick.onPaste = () => void hud!.builds.pasteFromClipboard();
  // a build opened while the picker is up (pasted, or from a link) has made the choice
  build.on((e) => e.type === 'load' && pick.isOpen && build.cls && pick.close());
  pick.onClose = (changed) => {
    hud!.reveal();
    if (!build.cls) return;
    const lost = beforePick.spent - spent;
    if (changed && lost > 0 && beforePick.code) {
      const was = beforePick.code;
      ctx.toast(`Your new choice cleared ${lost} point${lost === 1 ? '' : 's'}`, { label: 'Restore', hold: 10, run: () => build.load(was) && view.focusClass(1.3) });
    }
    if (changed) {
      view.focusClass(2.1, true);
      hud!.showHint();
    }
  };

  // ---- persistence: the URL always describes the build
  const save = () => {
    const code = build.encode();
    history.replaceState(null, '', code ? `#${code}` : location.pathname + location.search);
    if (code) localStorage.setItem(STORE_KEY, code);
    // tabs, bookmarks and history entries should say which build they hold
    const used = build.pointsUsed();
    const who = build.cls ? [build.loadout.name || build.asc?.name || build.cls.name, `${used.main + used.asc} pts`].join(' · ') : '';
    document.title = who ? `${who} — Pathweaver` : TITLE;
  };
  // A shared link replaces what this browser was holding. Find out before it is overwritten,
  // so the build that was being worked on can be kept and offered back.
  const mine = localStorage.getItem(STORE_KEY) ?? '';
  // A link can point at one piece of equipment (&i=helmet): it opens the loadout on that item.
  // Read it now: saving the build rewrites the address without it.
  const itemOf = (hash: string): SlotId | null => {
    const id = new URLSearchParams(hash.replace(/^#/, '')).get('i');
    return SLOTS.some((x) => x.id === id) ? (id as SlotId) : null;
  };
  const linkedItem = itemOf(location.hash);
  const fromLink = location.hash.length > 1 && build.decode(location.hash);
  const restored = fromLink || build.decode(mine);
  const replaced = fromLink && mine !== build.encode() && hud.builds.stash(mine) ? mine : '';
  if (restored) save();
  build.on(save);
  window.addEventListener('hashchange', () => {
    if (location.hash.slice(1) === build.encode()) return;
    // a link pasted into this tab: load it so that Undo brings the old build back
    const item = itemOf(location.hash);
    if (build.load(location.hash)) {
      view.focusClass(1.3);
      if (item && build.loadout.gear[item]) hud!.loadout.openSlot(item);
      else if (!isEmptyLoadout(build.loadout)) hud!.sheet.toggle(true);
      ctx.toast('Opened a shared build', { label: 'Undo', run: () => build.undo() });
    }
  });

  // ---- go
  (window as unknown as Record<string, unknown>).__app = { model, build, view, picker: pick, summary, hud, codex, inspector: card, loadout: hud.loadout, sheet: hud.sheet };
  let last = performance.now();
  const loop = (t: number) => {
    view.frame((t - last) / 1000);
    last = t;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  loader?.classList.add('done');
  setTimeout(() => loader?.remove(), 1000);
  view.intro();
  if (restored) {
    gsap.delayedCall(2.1, () => {
      hud!.reveal();
      view.focusClass(2.1, true);
    });
    // a link that carries a loadout opens on the build sheet: that is what was shared
    if (fromLink && linkedItem && build.loadout.gear[linkedItem]) gsap.delayedCall(2.6, () => hud!.loadout.openSlot(linkedItem));
    else if (fromLink && !isEmptyLoadout(build.loadout)) gsap.delayedCall(2.6, () => hud!.sheet.toggle(true));
    if (replaced) {
      gsap.delayedCall(3.2, () =>
        ctx.toast('Opened a shared build · yours is in Saved builds', {
          label: 'Go back to mine',
          hold: 12,
          run: () => {
            build.load(replaced);
            view.focusClass(1.3);
          },
        }),
      );
    }
  } else {
    gsap.delayedCall(1.5, () => pick.open('class'));
  }
}

boot().catch((e) => {
  console.error(e);
  const loader = document.getElementById('loader');
  if (!loader) return;
  const gl = /webgl/i.test(String(e));
  loader.querySelector('.loader-text')!.textContent = gl
    ? 'This planner needs WebGL 2 — try a current browser with hardware acceleration on'
    : 'Could not load the passive tree — check the console';
  (loader.querySelector('.loader-mark') as HTMLElement).style.animation = 'none';
});
