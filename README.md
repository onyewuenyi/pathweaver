# Pathweaver

An animated build planner for Path of Exile 2, built on Grinding Gear Games' official skill tree
export. Pick a class and ascendancy, click a node to read it and follow its keywords,
double-click to allocate the shortest path to it, fill in the character's level, skill gems,
supports and gear, and share all of it as one link.

Pathweaver is a fan-made tool. It is not affiliated with or endorsed by Grinding Gear Games.
Tree data and artwork are © Grinding Gear Games, taken from
[grindinggear/poe2-skilltree-export](https://github.com/grindinggear/poe2-skilltree-export).
Keyword definitions, skill details and unique item modifiers are game text as published by
[poe2db.tw](https://poe2db.tw/us/Keywords). Skill gems, base items and uniques come from the
[RePoE](https://repoe-fork.github.io/poe2/) export of the game files.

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

The gem and item lists in `public/loadout/` are committed too. To rebuild them after a patch:

```sh
node scripts/sync-loadout.mjs --refresh    # downloads the RePoE export into vendor/repoe
```

It also reads poe2db's unique item list (one page) for each unique's base type, requirements
and modifiers, which the export does not carry.

The export carries some entries that are not gems a player chooses. The script drops
placeholders ("Coming Soon", "[DNT]") and trims names that are templates ("Spectre: {0}" becomes
Spectre). It keeps weapons' default attacks, skills that supports or items trigger, and retired
skills, but marks them hidden (`h: 1`): old links that name one still read, and the lists do not
offer them.

A link can still name a gem or item the data no longer has. The loadout shows it rather than
dropping it: a gem's id is made readable ("SupportGemFork" reads Fork), a base type reads
"Unknown item", both carry a "?" icon, and their card says the entry may have been renamed or
removed and keeps its levels or modifiers until it is replaced.

Their icons are not copied: the loadout loads them from the RePoE site as a list is opened,
and shows a lettered stand-in for any that do not load.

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
- **A quiet background.** Behind the tree is still, deep ink: a soft pool of light where the
  tree stands with a faint warmth of the class colour, a vignette toward the edges, a few still
  stars and fine grain so the dark never bands. It is there to make the nodes, paths and names
  stand out, not to be looked at.
- **Loadout.** `L` (or the Loadout button) opens the character window, almost the whole screen
  (all of it on a phone). The header carries the class portrait, the build's name, the level
  (the level sets the passive budget: one point per level after the first plus 24 from quests,
  so 123 at level 100, and the bar turns red past it) and the attribute totals.
  *Equipment* lays the gear out as the game's inventory does: weapons tall either side, helmet
  and amulet above the body armour between the rings, gloves, belt and boots below, the life
  flask, three charms and the mana flask along the bottom, with a I/II switch for the second
  weapon set. Empty slots show a faint outline of what goes there; uniques glow in their
  colour, and an item the character can't wear yet carries a red mark. Resting on an item shows
  its card as in the game; choosing a slot opens it beside the doll (in a sheet from the bottom
  on a phone, which a pull down puts away): its art, properties, requirements, implicit and explicit modifiers, a box for the
  values you rolled, and buttons to change or unequip it, or to copy a link to the build that
  opens on that item (the link carries `&i=<slot>`). An empty slot opens the list straight
  away: uniques (searchable by modifier) or base types, each marked with what it needs if the
  character can't wear it yet. A search looks in both lists, so a base type typed while
  Uniques is showing is still found, under its own heading. Beside the doll, Strength, Dexterity and
  Intelligence add up class, tree and gear (attribute lines on gear are read, the low end of a
  range), with every item that needs more listed, and the keystones and ascendancy notables taken,
  each a way back to its node on the tree. Under it, each jewel socket taken on the tree
  holds its jewel, which also shows in the socket's card on the tree.
  *Skills* is a board of up to 12 skill or spirit gems, each linked to up to five supports
  drawn as sockets on a chain. A gem opens its card: tags, gem level and quality, description,
  stats, its supports (each one opens, and can be unlinked) and the supports the game suggests
  for it, one tap to link. Resting on any gem shows what it does. The gem and support lists can
  be narrowed to one colour (strength, dexterity or intelligence) with the dots beside the search.
  *Notes* is free text for the build, and for the current stage when there are stages. Copy as
  text, Save image and Share are in the window's bar. Escape steps back (list, then selection,
  then the window), and every edit can be undone.
- **Compare.** Each saved build (`B`) has a compare button: it opens a panel beside the tree
  with how many nodes each build takes that the other does not (click either count to light
  those nodes and frame them) and every stat total that differs, coloured by which build has
  more. Between two saved builds it also lists where the loadouts part: the level, skills only
  one of them uses, and each slot holding a different item. Each stage in a plan has the same button, so you can see what a later stage adds.
- **Stages.** "Plan in stages", along the bottom edge, turns the tree into a leveling plan:
  several trees in one build (Act 2, level 60, endgame…), each with its own level. A new stage
  starts as a copy of the one before it; click a stage to switch the tree to it, `[` and `]`
  step through them, double-click renames, and resting on another stage lights the nodes it
  would add. Each stage can carry its own notes (in the Notes tab: what to swap in, what to
  buy), shown when you switch to it and in the sheet. The whole plan travels in the link.
- **Build sheet.** The share button opens the build as a reader sees it: the class art, level,
  points, the gear on the same inventory doll (resting on an item shows its card, and choosing one
  opens the loadout on it), jewels, skills with their supports, the stages, the keystones and notables taken
  (each one flies to its node) and the notes. It copies the link, the tree alone as a poe2db
  link, or the whole build as Markdown with the link, for a forum post or a chat message.
  *Save image* draws a 1200×630 picture of the build (the tree framed on its path, class,
  level, skills, keystones), for Discord, Reddit or a video thumbnail. A link that
  carries a loadout opens on this sheet.
- **Refund all.** Beside the points counter, one click takes back every passive and ascendancy
  point and leaves the loadout alone; Undo puts them back.
- **Import.** A build made elsewhere opens by pasting it: anywhere on the page (the search
  box included: a build pasted there is opened, not searched for), into the box in Saved
  builds (`B`), or with *Paste a build* on the class screen. It reads a Pathweaver
  link, a poe2db passive-tree link (the tree is read; the loadout you have stays), and a
  **Path of Building** code (the PoE2 fork's Export): class and ascendancy, level, the active
  tree with the attribute chosen on each attribute node, the skill gems with their supports,
  levels and quality, the equipped items with the values they rolled, the jewels in their
  sockets, and the notes. When the file holds several trees they become stages. A gem or item
  this planner's data does not have is named in a message rather than dropped silently; a
  unique it does not know is kept as its base type with its modifiers. A link to pobb.in or
  another host is not the build itself: the message says to paste the code.
- **Paste from the game.** In the game, Ctrl + C over an item copies it as text. Pasted here
  (anywhere on the page, into an item list's search box or with its *Paste from game* button)
  it is equipped in its slot with the modifiers it rolled: a rare as its base type, a unique
  with its rolls, flasks by what they hold, a second ring in the other ring slot, a jewel in a
  free socket. The detailed copy (with Alt) is read too. A gem copied the same way joins the
  skill board with its level and quality, and a support links to the skill that is open;
  pasted into the list opened to change a skill, it takes that skill's place and keeps its
  supports.
- **Summary.** `S` opens totals for attributes, combined stats by category, and the notables
  and keystones taken. Pressing a total lights up the nodes it comes from. The Notables tab also
  lists the notables and keystones that are cheapest to reach next. The `+` on an attribute
  switches one attribute node to it, so a split can be rebalanced without finding the nodes.
- **Saved builds.** `B` keeps named builds in this browser: save, update, load and delete, each
  of which can be undone.
- **Undo, redo and share.** The build, loadout included, lives in the URL hash (the loadout
  deflated, so a full build is a few hundred characters) and in `localStorage`, so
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
| Motion | Shader-side easing for the tree, GSAP for camera flights and UI, [Motion](https://motion.dev) springs for the glow layer's uniforms |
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
  fetched when `navigator.gpu` exists, and it removes itself if the device fails. Nothing in
  the tree depends on it.
- **The background is one full-screen shader.** It is drawn in the tree's own WebGL pass
  (`gfx/background.ts`), so it sits behind the nodes and goes through the same bloom. It does
  not move on its own; only its stars shift a little with the camera, for depth.

## Layout

```
src/
  data/     export types, model.ts: raw JSON to nodes, edges, classes, ascendancies,
            glossary.ts: keywords, skills, and where each is used on the tree, and
            catalog.ts: the skill gems, base items and uniques a loadout can hold
  state/    build.ts (allocation, pathing, undo, share codes), stats.ts (aggregation),
            loadout.ts (level, skills, gear, notes, and how they pack into a link),
            codes.ts (reading and writing poe2db tree links),
            requirements.ts (attributes from gear, and what each item needs)
  gfx/      one file per render layer (labels.ts draws node names), camera.ts,
            stage.ts (renderer and post), aura.ts + aura.wgsl (the WebGPU glow layer),
            aether.ts + aether/*.wgsl (an earlier moving WebGPU background, no longer
            loaded),
            treeView.ts (ties layers to the build, input, hover and cascades)
  ui/       HUD, class picker, tooltip, search, summary, minimap, builds.ts (saved builds
            and import), inspector.ts (the pinned detail card), markup.ts (keyword and skill
            links), loadout.ts (the character window and its paper doll), sheet.ts (the build sheet),
            stages.ts (the stage strip), compare.ts (comparing with a saved build),
            card.ts (the build picture)
  theme.ts  per-class accent and the tints behind the tree
scripts/
  sync-data.mjs       fetch and copy the export
  sync-glossary.mjs   build public/glossary/ from poe2db.tw
  sync-loadout.mjs    build public/loadout/ from the RePoE export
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
`summary`, `hud`, `codex`, `inspector`, `loadout`, `sheet`) for scripting.

## Known limits

- The passive budget assumes every quest point has been collected; ascendancy points are
  fixed at 8, and weapon-set points are not modelled.
- Gear is a record, not a calculator: a unique shows its modifier ranges (25 of about 500 have
  none listed yet), base types show their base stats, and typed modifiers are text. Only
  attribute lines are read, for requirement checks; nothing else on the gear or gems feeds the
  stat totals or any DPS figure. Gem attribute requirements are not checked.
- The gem and item lists come from the game files and include a few entries that cannot be
  obtained in the current league.
- Jewel sockets can be allocated, but jewels themselves cannot be socketed or configured.
- Stat totals add up identical stat lines. They do not model how stats interact.
- A node with several possible effects lists them all; which one applies to your build is not
  worked out, and those effects are not counted in the stat totals.
- Skill pages show the range across gem levels 1 to 20, not the value at your level. A skill
  with no card on poe2db (currently one) falls back to the export's level 1 values.
- Requires WebGL 2. WebGPU is optional and adds the glow layer.
- `npm audit` reports advisories in a server tool that `vgpu` depends on. It is not imported
  by the site and none of it reaches the browser bundle.
