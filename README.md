# Pathweaver

An animated passive-tree planner for Path of Exile 2, built on Grinding Gear Games' official
skill tree export. Pick a class and ascendancy, click a node to read it and follow its keywords,
double-click to allocate the shortest path to it, and share the build as a link.

Pathweaver is a fan-made tool. It is not affiliated with or endorsed by Grinding Gear Games.
Tree data and artwork are © Grinding Gear Games, taken from
[grindinggear/poe2-skilltree-export](https://github.com/grindinggear/poe2-skilltree-export).
Keyword definitions and skill details are game text as published by
[poe2db.tw](https://poe2db.tw/us/Keywords).

## Running it

```sh
npm install
npm run dev        # http://localhost:5199
npm run build      # type-check, then bundle into dist/
npm run preview    # serve dist/
```

`dev` and `build` first run `npm run sync-data`, which clones the export into `vendor/` on the
first run and copies `data.json` and the sprite atlases into `public/tree/`. Neither folder is
committed. To pick up a new tree version:

```sh
UPDATE_TREE=1 npm run sync-data
```

The glossary in `public/glossary/` (keyword definitions, granted skills and their icons) is
committed, so nothing above needs poe2db to be reachable. To rebuild it after a game patch:

```sh
npm run sync-glossary                          # reuses pages cached in vendor/poe2db-cache
node scripts/sync-glossary.mjs --refresh       # fetches every page again
```

It reads the keyword index once, then one page per skill the tree can grant (about 90), with a
pause between requests. It ends by listing any tree keyword that still has no definition.

The dev server is pinned to port 5199 (`vite.config.ts`), and the build uses relative asset
paths, so `dist/` can be hosted from any sub-path.

## What it does

- **Path allocation.** Hovering a node previews the shortest route from your build in ice blue;
  double-clicking (or Shift-clicking) allocates it, and so does Enter while its card is open.
  Hovering an allocated node shows in red everything that would be cut off if you refunded it.
- **What it costs, everywhere.** Any list that names a node — search results, a keyword's
  passives, the summary — shows how many points it is from your build, and lists are ordered
  nearest first. A node's card adds up what the nodes along the way give you, or, for a refund,
  what the nodes beyond it would take with them.
- **Detail card.** A single click pins a node's card in a top corner, clear of the node and the
  path to it, where it stays until closed (Esc, the ×, or a click on empty space). It moves to
  the other corner by itself if the node ends up underneath it; the ⇄ button swaps corners and
  remembers the choice, and the ⌖ button flies back to the node, which a ring marks on the tree. Every keyword in it is a link: Guard opens the
  definition of Guard in the same card, and the keywords inside that definition go deeper
  again. Breadcrumbs, the back arrow and Backspace step back one page; hovering a link shows a
  short preview first. The card also carries the Allocate / Refund button and, for attribute
  nodes, the Strength / Dexterity / Intelligence switch.
- **Granted skills.** A node that grants a skill (Summon Squire, a Standard, a Concoction…)
  shows it as a row that opens the skill's own page: tags, cost, description, every stat line
  with its level range, and quality effects. Nodes whose effect depends on a choice elsewhere
  list each possible effect.
- **Glossary.** There is no glossary page. Each keyword page lists the passives on your tree
  that use it and can light them all up, lists the entries that build on it, and is reachable
  by typing its name into search.
- **Classes and ascendancies.** All 12 classes, including the class-specific node swaps for
  classes that share a start. The chosen ascendancy's tree is drawn inside the central hub over
  its painting.
- **Attribute nodes.** Right-click an allocated attribute node to cycle Strength, Dexterity and
  Intelligence.
- **Search.** `/` searches names and stat text, dims everything else and puts a beacon on each
  match. Keywords and granted skills matching by name are offered first. Moving through the
  results previews each one's route on the tree; Enter flies to it and opens its card, and
  Ctrl/⌘ + Enter allocates it. Results are the chosen class's own versions of the nodes it
  swaps, ordered nearest first, and while a search is on, the names of everything else dim.
- **Names at every zoom.** Notables and keystones are named at a constant text size however far
  out you are, and a name can be hovered and clicked like its node. Where names would collide, the more important one is shown: the pinned or hovered
  node, then the previewed route, your allocated nodes, search matches, keystones, notables.
- **Glow layer (WebGPU browsers).** From far out, search and keyword matches glow as clusters,
  the previewed route becomes a string of lights with a crest running toward its target, and
  the pinned node gets a halo. Without WebGPU the planner works the same, minus these glows.
- **Summary.** `S` opens totals for attributes, combined stats by category, and the notables
  and keystones taken. Pressing a total lights up the nodes it comes from. The Notables tab also
  lists the notables and keystones that are cheapest to reach next. The `+` on an attribute
  switches one attribute node to it, so a split can be rebalanced without finding the nodes.
- **Saved builds.** `B` keeps named builds in this browser: save, update, load and delete, each
  of which can be undone.
- **Undo, redo, reset and share.** The build lives in the URL hash and in `localStorage`, so
  reloading or opening a shared link restores it. Opening someone else's link first puts the
  build you were working on into Saved builds, and offers it back. A change that spends or
  frees many points at once leaves an Undo prompt; the class picker says what a switch will
  clear, and offers the old build back afterwards.
- **Navigation.** Drag, scroll or pinch; a minimap that also marks the pinned node and, during
  a search, where every match is; `F` fits the tree, `H` returns to your start,
  `?` lists every shortcut. On touch, the first tap opens the card and a second tap on the same
  node commits; on a phone the card is a sheet along the bottom edge.

## Stack

| | |
| --- | --- |
| Rendering | three.js `WebGLRenderer` with hand-written `ShaderMaterial`s, plus `EffectComposer` bloom |
| Glow layer | [vgpu](https://vgpu.sh) on a second, WebGPU canvas composited additively; optional and loaded on demand |
| Motion | Shader-side easing for the tree, GSAP for camera flights and UI, [Motion](https://motion.dev) springs bound to the glow layer's uniforms |
| UI | TypeScript and CSS, no framework |
| Build | Vite, TypeScript in strict mode |
| Checks | `playwright-core` driving the installed Chrome |

The tree has about 5,400 nodes and 5,700 edges, and any of them can be animating at once.
That ruled out a retained scene graph (PixiJS was tried first and dropped) and a framework
re-rendering on every hover. Instead:

- **Each layer is one draw call.** Nodes are a single instanced mesh and edges a single indexed
  mesh. Mastery sigils, sparks and the background are one each, and the hub is two quads.
- **State changes are timestamps, not tweens.** Every boolean visual state (allocated, hovered,
  on the preview path, dimmed, search match) is one float per instance: the sign is the target
  state and the magnitude is when the change began. The shader eases from that timestamp. A
  30-node allocation cascade is 30 future timestamps written once, with no per-frame CPU work.
- **No three.js camera.** The projection is two uniforms (centre and zoom), which keeps
  screen-space sizing and level of detail simple: far out, nodes become constellation dots with
  a minimum pixel size; close in, they switch to atlas icons and frames.
- **HDR light with bloom.** Layers blend premultiplied, so a shader can add light on top of
  coverage. Only values above the bloom threshold glow, which keeps the idle tree calm and
  makes allocated paths stand out.
- **Names are one texture and one draw call.** Every name is drawn once into a single-channel
  atlas at start-up; an instanced quad per node samples it, and the outline is grown from the
  glyphs in the shader. Which names fit is decided on the CPU with a small overlap grid.
- **WebGPU is an extra, not a requirement.** The glow layer is a separate chunk that is only
  fetched when `navigator.gpu` exists, draws on its own transparent canvas, and removes itself
  if the device fails. Nothing in the tree depends on it.

## Layout

```
src/
  data/     export types, model.ts: raw JSON to nodes, edges, classes, ascendancies, and
            glossary.ts: keywords, skills, and where each is used on the tree
  state/    build.ts (allocation, pathing, undo, share codes), stats.ts (aggregation)
  gfx/      one file per render layer (labels.ts draws node names), camera.ts,
            stage.ts (renderer and post), aura.ts + aura.wgsl (the WebGPU glow layer),
            treeView.ts (ties layers to the build, input, hover and cascades)
  ui/       HUD, class picker, tooltip, search, summary, minimap, builds.ts (saved builds),
            inspector.ts (the pinned detail card), markup.ts (keyword and skill links)
  theme.ts  per-class accent and nebula colours
scripts/
  sync-data.mjs       fetch and copy the export
  sync-glossary.mjs   build public/glossary/ from poe2db.tw
  shot.mjs            headless screenshot and interaction harness
```

`model.ts` is where the export's quirks are handled: arc edges are rebuilt from orbit data,
mastery nodes become background sigils rather than pathable nodes, anoint-only and placeholder
nodes are dropped, and each ascendancy tree is moved and scaled into the hub.

## Visual checks

With the dev server running:

```sh
node scripts/shot.mjs --out /path/to/shot.png
node scripts/shot.mjs --out /path/to/shot.png --w 390 --h 844 --dpr 2
node scripts/shot.mjs --script /path/to/flow.mjs
```

A flow file default-exports `async (page, shot) => { … }` and gets a Playwright page plus a
`shot(path)` helper. The app exposes `window.__app` (`model`, `build`, `view`, `picker`,
`summary`, `hud`, `codex`, `inspector`) for scripting.

## Known limits

- Point totals are fixed at 123 passive and 8 ascendancy points; weapon-set points are not
  modelled.
- Jewel sockets can be allocated, but jewels themselves cannot be socketed or configured.
- Stat totals add up identical stat lines. They do not model how stats interact.
- A node with several possible effects lists them all; which one applies to your build is not
  worked out, and those effects are not counted in the stat totals.
- Skill pages show the range across gem levels 1 to 20, not the value at your level. A skill
  with no card on poe2db (currently one) falls back to the export's level 1 values.
- Requires WebGL 2. WebGPU is optional and only adds the glow layer.
- `npm audit` reports advisories in a server tool that `vgpu` depends on. It is not imported
  by the site and none of it reaches the browser bundle.
