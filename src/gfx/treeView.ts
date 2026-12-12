import gsap from 'gsap';
import { animate } from 'motion';
import * as THREE from 'three';
import { pairKey, type TreeEdge, type TreeModel, type TreeNode } from '../data/model';
import type { Build, BuildEvent } from '../state/build';
import { themeFor } from '../theme';
import { loadAtlas } from './atlas';
import type { Aether } from './aether';
import type { Aura } from './aura';
import { Background } from './background';
import { Camera } from './camera';
import { DecalLayer } from './decals';
import { drawDuration, EdgeLayer } from './edges';
import { HubLayer } from './hub';
import { LabelLayer } from './labels';
import { NodeLayer } from './nodes';
import { now, shared } from './shared';
import { SparkLayer } from './sparks';
import { Stage } from './stage';

export interface HoverInfo {
  node: TreeNode;
  /** Unallocated nodes a click would take, nearest first; null when unreachable. */
  path: number[] | null;
  /** Allocated nodes a click would refund (includes the node itself). */
  orphans: number[];
}

const CELL = 320;

/** Binds the Build to the GPU layers: visibility, allocation cascades, hover previews, input. */
export class TreeView {
  readonly camera: Camera;
  hovered: TreeNode | null = null;

  /** The node whose detail card is open: it keeps showing the path a click would take. */
  pinned: TreeNode | null = null;
  /** Who set the current search highlight ('' when there is none). */
  searchOwner = '';

  onHover: (info: HoverInfo | null) => void = () => {};
  /** A plain click: open the node's detail card, or close it when the click hit empty space. */
  onInspect: (node: TreeNode | null) => void = () => {};
  onNeedClass: () => void = () => {};
  onDenied: (node: TreeNode) => void = () => {};
  onContext: (node: TreeNode, sx: number, sy: number) => void = () => {};
  onFrame: () => void = () => {};

  /** Names under notables and keystones. */
  readonly labels: LabelLayer;
  /** Optional WebGPU glow layer; absent where WebGPU is. */
  private aura: Aura | null = null;
  private aether: Aether | null = null;

  private grid = new Map<number, TreeNode[]>();
  private previewNodes: TreeNode[] = [];
  private previewEdges: TreeEdge[] = [];
  private search: Set<number> | null = null;
  private dist = new Map<number, number>();
  private icons: string[];
  /** Node just clicked: its preview stays quiet until the pointer moves on. */
  private quiet = -1;
  private pointer: { x: number; y: number } | null = null;
  private dragging = false;

  private constructor(
    readonly stage: Stage,
    readonly model: TreeModel,
    readonly build: Build,
    private bg: Background,
    private hub: HubLayer,
    private decals: DecalLayer,
    private edges: EdgeLayer,
    private nodes: NodeLayer,
    private sparks: SparkLayer,
  ) {
    this.camera = new Camera(model.bounds);
    this.icons = model.nodeList.map((n) => n.icon);
    this.labels = new LabelLayer(model, build);
    stage.scene.add(bg.mesh, hub.group, decals.mesh, edges.mesh, nodes.mesh, sparks.mesh, this.labels.mesh);
    stage.resize();
    this.camera.resize(stage.width, stage.height);
    this.camera.jumpTo(0, 0, this.camera.fitZoom());
    this.bindInput();
    build.on((e) => this.onBuild(e));
    this.fullSync(false);
  }

  static async create(canvas: HTMLCanvasElement, model: TreeModel, build: Build): Promise<TreeView> {
    const stage = new Stage(canvas);
    const [skills, skillsOff, frames, ring, mOn, mOff] = await Promise.all([
      loadAtlas('skills'),
      loadAtlas('skills-disabled'),
      loadAtlas('frame'),
      loadAtlas('group-background'),
      loadAtlas('mastery-effect-active'),
      loadAtlas('mastery-effect-disabled'),
    ]);
    return new TreeView(
      stage,
      model,
      build,
      new Background(),
      new HubLayer(ring),
      new DecalLayer(model, mOn, mOff),
      new EdgeLayer(model),
      new NodeLayer(model, skills, skillsOff, frames),
      new SparkLayer(),
    );
  }

  // ------------------------------------------------------------------ frame

  frame(dt: number) {
    shared.uTime.value += Math.min(dt, 0.1);
    if (this.stage.resize()) this.camera.resize(this.stage.width, this.stage.height);
    this.camera.update(dt);
    if (this.pointer && !this.dragging && this.camera.isMoving) this.setHover(this.pick(this.pointer.x, this.pointer.y));
    this.nodes.flush();
    this.edges.flush();
    this.sparks.flush();
    this.labels.update(dt, this.camera, this.stage.renderer, { pinned: this.pinned, hovered: this.hovered, path: this.previewNodes, matches: this.search }, (pad) => this.nodesInView(pad));
    if (this.aether) {
      this.aether.setPointer(this.dragging ? null : this.pointer);
      const mix = this.aether.render(this.camera, this.stage.width, this.stage.height, shared.uDpr.value, now(), dt);
      this.bg.setAether(mix > 0 ? this.aether.texture : null, mix);
    }
    this.stage.render();
    this.aura?.render(this.camera, this.stage.width, this.stage.height, shared.uDpr.value, now());
    this.onFrame();
  }

  /** Reveal the tree outward from the hub while the camera settles back. */
  intro() {
    shared.uIntro.value = now() + 0.15;
    const fit = this.camera.fitZoom();
    this.camera.jumpTo(0, 0, fit * 2.4);
    this.camera.flyTo(0, 0, fit, 2.8, 'power2.inOut');
  }

  screenOf(n: TreeNode) {
    return this.camera.worldToScreen(n.x, n.y);
  }

  flyToNode(n: TreeNode, zoom = Math.max(this.camera.zoom, 0.5), duration = 1.2) {
    this.camera.flyTo(n.x, n.y, zoom, duration);
  }

  /** Frame the region a class starts in. `swoop` gives the arrival depth: see {@link swoop}. */
  focusClass(duration = 1.6, swoop = false) {
    const c = this.build.cls;
    const start = c ? this.model.nodes.get(c.startNode) : null;
    if (!start) return this.camera.fit(duration);
    this.camera.flyTo(start.x * 2.5, start.y * 2.5, Math.min(0.2, this.camera.fitZoom() * 4.2), duration);
    if (swoop) this.swoop(duration);
  }

  /**
   * A moment of depth as the camera arrives: the tree lies back like a chart on a table and
   * stands up level as the move ends. The canvases are tipped in 3D for the length of the move
   * only; nothing can be clicked while a tipped canvas would put it somewhere else.
   */
  private swoop(duration: number) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const layers = [this.stage.canvas, ...document.querySelectorAll<HTMLElement>('canvas.aura')];
    this.stage.canvas.style.pointerEvents = 'none';
    for (const el of layers) el.style.transformOrigin = '50% 62%';
    // the eye sits in proportion to the screen, so the tipped canvas still covers it at any size
    const eye = Math.round(window.innerHeight * 1.25);
    // one value from tipped to level; written as a whole transform so it ends with none at all
    void animate(1, 0, {
      duration: duration * 0.96,
      ease: [0.3, 0.72, 0.18, 1],
      onUpdate: (k) => {
        const t = `perspective(${eye}px) rotateX(${(28 * k).toFixed(3)}deg) scale(${(1 + 0.46 * k).toFixed(4)})`;
        for (const el of layers) el.style.transform = t;
      },
    }).then(() => {
      for (const el of layers) {
        el.style.transform = '';
        el.style.transformOrigin = '';
      }
      this.stage.canvas.style.pointerEvents = '';
    });
  }

  // ------------------------------------------------------------------ build sync

  private onBuild(e: BuildEvent) {
    if (e.type === 'loadout') return; // skills, gear and notes leave the tree as it is
    if (e.type === 'allocate') this.cascadeAllocate(e.nodes);
    else if (e.type === 'deallocate') this.cascadeRefund(e.nodes);
    else if (e.type === 'attr') this.syncIcons();
    else this.fullSync(true);
    this.setHover(this.hovered, true);
  }

  private fullSync(animateTheme: boolean) {
    this.syncIcons();
    this.rebuildGrid();
    this.refresh();
    this.applyTheme(animateTheme);
  }

  private applyTheme(animate: boolean) {
    const b = this.build;
    const theme = themeFor(b.cls?.name);
    const d = animate ? 1.6 : 0;
    const { a, b: tb } = this.bg.tints;
    gsap.to(a, { r: theme.tintA[0], g: theme.tintA[1], b: theme.tintA[2], duration: d, ease: 'power2.out', overwrite: true });
    gsap.to(tb, { r: theme.tintB[0], g: theme.tintB[1], b: theme.tintB[2], duration: d, ease: 'power2.out', overwrite: true });
    this.aether?.setTheme(theme, d);
    this.aether?.setPoints(this.spent(), animate);
    this.nodes.setAccent(new THREE.Color(theme.accent));
    const start = b.cls ? this.model.nodes.get(b.cls.startNode) : null;
    void this.hub.show(b.cls?.name ?? null, b.asc?.artIndex ?? 0, start ? Math.atan2(start.y, start.x) : null, !!b.asc);
  }

  /** Temporarily wash the nebula in another class's colours (picker hover); null restores the build's own. */
  previewTheme(className: string | null) {
    const theme = themeFor(className ?? this.build.cls?.name);
    const { a, b } = this.bg.tints;
    gsap.to(a, { r: theme.tintA[0], g: theme.tintA[1], b: theme.tintA[2], duration: 0.9, ease: 'power2.out', overwrite: true });
    gsap.to(b, { r: theme.tintB[0], g: theme.tintB[1], b: theme.tintB[2], duration: 0.9, ease: 'power2.out', overwrite: true });
    this.aether?.setTheme(theme, 0.9);
  }

  private syncIcons() {
    for (const n of this.model.nodeList) {
      if (n.kind === 'mastery') continue;
      const icon = this.build.view(n).icon;
      if (icon !== this.icons[n.index]) {
        this.icons[n.index] = icon;
        this.nodes.setIcon(n, icon);
      }
    }
  }

  /**
   * Push the build's state to the GPU. `nodeAt` / `edgeAt` schedule individual flips in the
   * future, which is how cascades are choreographed without any per-frame CPU work.
   */
  private refresh(nodeAt?: Map<number, number>, edgeAt?: Map<number, number>) {
    const b = this.build;
    const { model, nodes, edges } = this;
    const hasClass = !!b.cls;
    const search = this.search;

    for (const n of model.nodeList) {
      if (n.kind === 'mastery') continue;
      const avail = b.isAvailable(n);
      const alloc = avail && b.allocated.has(n.id);
      nodes.set('vis', n, avail);
      nodes.set('alloc', n, alloc, nodeAt?.get(n.id));
      let reach = false;
      if (hasClass && avail && !alloc) {
        reach = n.isMultipleChoiceOption
          ? n.multipleChoiceParent !== null && b.allocated.has(n.multipleChoiceParent)
          : n.adj.some((a) => b.allocated.has(a));
      }
      nodes.set('reach', n, reach);
      nodes.set('dim', n, !!search && !search.has(n.id));
      nodes.set('match', n, !!search && search.has(n.id));
    }

    // Distance from the build's roots along allocated edges: drives the outward energy flow.
    const dist = this.dist;
    dist.clear();
    const queue: number[] = [];
    for (const root of [b.cls?.startNode, b.asc?.startNode]) {
      if (root !== undefined && b.allocated.has(root)) {
        dist.set(root, 0);
        queue.push(root);
      }
    }
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi];
      for (const nb of model.nodes.get(cur)!.adj) {
        if (dist.has(nb) || !b.allocated.has(nb)) continue;
        dist.set(nb, dist.get(cur)! + model.edgeByPair.get(pairKey(cur, nb))!.length);
        queue.push(nb);
      }
    }

    for (const e of model.edges) {
      if (e.hidden) continue;
      const na = model.nodes.get(e.a)!;
      const nb = model.nodes.get(e.b)!;
      const vis = b.isAvailable(na) && b.isAvailable(nb);
      const alloc = vis && b.allocated.has(e.a) && b.allocated.has(e.b);
      edges.setVisible(e, vis);
      if (alloc) {
        const da = dist.get(e.a) ?? 0;
        const db = dist.get(e.b) ?? 0;
        edges.setFlow(e, Math.min(da, db), da <= db);
      }
      let at = edgeAt?.get(e.index);
      if (at === undefined && nodeAt) {
        const ta = nodeAt.get(e.a);
        const tb = nodeAt.get(e.b);
        if (ta !== undefined || tb !== undefined) {
          at = alloc ? Math.max(ta ?? 0, tb ?? 0) : Math.min(ta ?? Infinity, tb ?? Infinity);
        }
      }
      edges.setAlloc(e, alloc, at);
      edges.setDim(e, !!search);
    }

    this.decals.sync(b.allocated, !!search);
  }

  private cascadeAllocate(path: number[]) {
    const { model, build } = this;
    const t0 = now();
    const inPath = new Set(path);
    const nodeAt = new Map<number, number>();
    const edgeAt = new Map<number, number>();
    let t = t0;
    let prev: number | null = null;
    for (const id of path) {
      const n = model.nodes.get(id)!;
      const from: number | undefined =
        prev !== null && n.adj.includes(prev) ? prev : n.adj.find((a) => build.allocated.has(a) && !inPath.has(a));
      const edge = from !== undefined ? model.edgeByPair.get(pairKey(id, from)) : undefined;
      if (edge) {
        edgeAt.set(edge.index, t);
        t += drawDuration(edge.length) * 0.82;
      }
      nodeAt.set(id, t);
      prev = id;
    }
    // Long paths are compressed so the whole cascade always lands inside a second.
    const total = t - t0;
    const k = total > 0.95 ? 0.95 / total : 1;
    for (const [id, v] of nodeAt) nodeAt.set(id, t0 + (v - t0) * k);
    for (const [id, v] of edgeAt) edgeAt.set(id, t0 + (v - t0) * k);

    this.syncIcons();
    this.refresh(nodeAt, edgeAt);

    for (const id of path) {
      const n = model.nodes.get(id)!;
      const big = n.kind === 'keystone' ? 3 : n.kind === 'notable' || n.kind === 'jewel' ? 2 : 1;
      this.sparks.burst(n.x, n.y, 5 + big * 7, 190 + big * 120, n.radius * (0.1 + big * 0.02), 0.5 + big * 0.2, nodeAt.get(id));
    }
    this.stir(path, nodeAt, 1);
  }

  private cascadeRefund(lost: number[]) {
    const t0 = now();
    const step = Math.min(0.04, 0.5 / Math.max(1, lost.length));
    const nodeAt = new Map<number, number>();
    lost.forEach((id, i) => nodeAt.set(id, t0 + i * step));
    this.syncIcons();
    this.refresh(nodeAt);
    for (const id of lost) {
      const n = this.model.nodes.get(id)!;
      this.sparks.burst(n.x, n.y, 6, 150, n.radius * 0.1, -1, nodeAt.get(id));
    }
    this.stir(lost, nodeAt, -1);
  }

  /**
   * Tell the living background where points were just spent (sign 1) or refunded (-1). It can run
   * only a handful of bursts at once, so a long path sends its last node and its biggest ones.
   */
  private stir(ids: number[], nodeAt: Map<number, number>, sign: 1 | -1) {
    const aether = this.aether;
    if (!aether || !ids.length) return;
    const weight = (id: number) => {
      const kind = this.model.nodes.get(id)!.kind;
      return kind === 'keystone' ? 1.5 : kind === 'notable' || kind === 'jewel' ? 1.05 : 0.55;
    };
    const end = ids[ids.length - 1];
    const rest = ids.filter((id) => id !== end && weight(id) > 0.6).sort((a, b) => weight(b) - weight(a)).slice(0, 3);
    for (const id of [...rest, end]) {
      const n = this.model.nodes.get(id)!;
      aether.burst(n.x, n.y, sign * Math.max(weight(id), id === end ? 0.75 : 0), nodeAt.get(id) ?? now());
    }
    aether.setPoints(this.spent(), true);
  }

  // ------------------------------------------------------------------ search

  private spent() {
    const used = this.build.pointsUsed();
    return used.main + used.asc;
  }

  /** Attach the living background once it has started, and bring it up to date. */
  setAether(aether: Aether) {
    this.aether = aether;
    aether.setTheme(themeFor(this.build.cls?.name), 0);
    aether.setPoints(this.spent(), false);
  }

  /** Attach the glow layer once it has started, and bring it up to date. */
  setAura(aura: Aura) {
    this.aura = aura;
    aura.setHidden(this.labels.hidden);
    this.syncMatches();
    this.syncRoute();
  }

  /** True while something covers the tree: names and glows fade out. */
  set covered(v: boolean) {
    this.labels.hidden = v;
    this.aura?.setHidden(v);
  }

  private syncMatches() {
    if (!this.aura) return;
    const nodes: TreeNode[] = [];
    if (this.search) {
      for (const id of this.search) {
        const n = this.model.nodes.get(id);
        if (n) nodes.push(n);
      }
    }
    this.aura.setMatches(nodes.length ? nodes : null);
  }

  private syncRoute() {
    if (!this.aura) return;
    const route = this.previewNodes;
    const refund = route.length > 0 && this.build.allocated.has(route[0].id);
    const targets: TreeNode[] = [];
    if (this.pinned) targets.push(this.pinned);
    const end = !refund && route.length ? route[route.length - 1] : null;
    if (end && end !== this.pinned) targets.push(end);
    this.aura.setRoute(route, refund, targets);
  }

  /** The nodes a search or a highlight has lit, and a counter that changes whenever they do. */
  get matches(): ReadonlySet<number> | null {
    return this.search;
  }
  matchesRev = 0;

  setSearch(matches: Set<number> | null, owner = 'search') {
    this.labels.invalidate();
    this.matchesRev++;
    this.search = matches;
    this.syncMatches();
    this.searchOwner = matches ? owner : '';
    this.refresh();
  }

  /** Pull the camera back (or in) until every one of `nodes` is on screen. */
  frameNodes(nodes: TreeNode[], duration = 1.3) {
    if (!nodes.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
    }
    const cam = this.camera;
    const w = cam.width - cam.inset.left - cam.inset.right;
    const h = cam.height - cam.inset.top - cam.inset.bottom;
    const zoom = Math.min(w / (maxX - minX + 2400), h / (maxY - minY + 2400), 0.5);
    cam.flyTo((minX + maxX) / 2, (minY + maxY) / 2, zoom, duration);
  }

  // ------------------------------------------------------------------ hover

  private rebuildGrid() {
    this.grid.clear();
    for (const n of this.model.nodeList) {
      if (n.kind === 'mastery' || !this.build.isAvailable(n)) continue;
      const key = cellKey(Math.floor(n.x / CELL), Math.floor(n.y / CELL));
      let cell = this.grid.get(key);
      if (!cell) this.grid.set(key, (cell = []));
      cell.push(n);
    }
  }

  /** Nodes currently on screen (used for name labels). */
  nodesInView(pad = 120): TreeNode[] {
    const a = this.camera.screenToWorld(0, 0);
    const b = this.camera.screenToWorld(this.camera.width, this.camera.height);
    const out: TreeNode[] = [];
    for (let cy = Math.floor((a.y - pad) / CELL); cy <= Math.floor((b.y + pad) / CELL); cy++) {
      for (let cx = Math.floor((a.x - pad) / CELL); cx <= Math.floor((b.x + pad) / CELL); cx++) {
        const cell = this.grid.get(cellKey(cx, cy));
        if (!cell) continue;
        for (const n of cell) if (n.x > a.x - pad && n.x < b.x + pad && n.y > a.y - pad && n.y < b.y + pad) out.push(n);
      }
    }
    return out;
  }

  pick(sx: number, sy: number): TreeNode | null {
    const w = this.camera.screenToWorld(sx, sy);
    const slop = 9 / this.camera.zoom; // minimum finger-friendly radius in world units
    const reach = Math.max(130, slop);
    const cx0 = Math.floor((w.x - reach) / CELL);
    const cx1 = Math.floor((w.x + reach) / CELL);
    const cy0 = Math.floor((w.y - reach) / CELL);
    const cy1 = Math.floor((w.y + reach) / CELL);
    let best: TreeNode | null = null;
    let bestScore = Infinity;
    let direct = false;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const cell = this.grid.get(cellKey(cx, cy));
        if (!cell) continue;
        for (const n of cell) {
          const d = Math.hypot(n.x - w.x, n.y - w.y);
          const r = Math.max(n.radius * 1.02, slop);
          if (d > r) continue;
          const score = d / r;
          if (score < bestScore) {
            bestScore = score;
            best = n;
            direct = d <= n.radius && n.radius * this.camera.zoom >= 5;
          }
        }
      }
    }
    // A name is a far bigger target than a distant node, and it wins over a speck that only
    // happens to sit under it. A node you are plainly pointing at still wins over a name.
    return direct ? best : this.labels.hit(sx, sy) ?? best;
  }

  setHover(n: TreeNode | null, force = false) {
    if (n === this.hovered && !force) return;
    if (n !== this.pointed) this.pointed = null; // anything else taking the hover ends a pointing-out
    this.labels.invalidate();
    this.applyHover(n);
    this.syncRoute();
  }

  /**
   * Point a node out from the interface (a row in the card, a search result): light it and preview
   * its route. Unlike a real hover this never shows the refund warning.
   */
  showNode(n: TreeNode | null) {
    this.pointed = n;
    this.setHover(n, true);
  }
  private pointed: TreeNode | null = null;

  /** True while the interface, not the pointer, is what lit the hovered node. */
  get pointing() {
    return !!this.pointed;
  }

  private applyHover(n: TreeNode | null) {
    const { nodes, edges, build, model } = this;
    for (const p of this.previewNodes) {
      nodes.set('path', p, false);
      nodes.set('refund', p, false);
    }
    for (const e of this.previewEdges) edges.setPreview(e, 0);
    this.previewNodes = [];
    this.previewEdges = [];
    if (this.hovered && this.hovered !== n) {
      nodes.set('hover', this.hovered, false);
      this.quiet = -1;
    }
    this.hovered = n;
    if (!n) this.stage.canvas.style.cursor = '';
    // With nothing under the pointer, the pinned node goes on showing the path a click would take.
    const focus = n ?? this.pinned;
    if (!focus) {
      this.onHover(null);
      return;
    }
    const hovering = !!n;
    n = focus;

    if (hovering) nodes.set('hover', n, true);
    const info: HoverInfo = { node: n, path: null, orphans: [] };
    const show = this.quiet !== n.id;
    if (build.allocated.has(n.id)) {
      info.orphans = build.orphansOf(n.id);
      // a refund preview is alarming to leave on screen, so it needs the pointer on the node
      if (show && hovering && n !== this.pointed) {
        const lost = new Set(info.orphans);
        for (const id of info.orphans) {
          const ln = model.nodes.get(id)!;
          nodes.set('refund', ln, true);
          this.previewNodes.push(ln);
          for (const ei of model.edgesOf.get(id) ?? []) {
            const e = model.edges[ei];
            const other = e.a === id ? e.b : e.a;
            if (!build.allocated.has(other) || (lost.has(other) && other < id)) continue;
            edges.setPreview(e, 2);
            this.previewEdges.push(e);
          }
        }
      }
    } else if (build.cls) {
      info.path = build.pathTo(n.id);
      if (info.path && show) {
        const inPath = new Set(info.path);
        let prev: number | undefined;
        let base = 0;
        for (const id of info.path) {
          const pn = model.nodes.get(id)!;
          nodes.set('path', pn, true);
          this.previewNodes.push(pn);
          let from: number | undefined = prev !== undefined && pn.adj.includes(prev) ? prev : undefined;
          if (from === undefined) {
            // attach to the nearest-to-root allocated neighbour so the march direction is continuous
            for (const a of pn.adj) {
              if (!build.allocated.has(a) || inPath.has(a)) continue;
              if (from === undefined || (this.dist.get(a) ?? 0) < (this.dist.get(from) ?? 0)) from = a;
            }
            base = from !== undefined ? this.dist.get(from) ?? 0 : 0;
          }
          const e = from !== undefined ? model.edgeByPair.get(pairKey(id, from)) : undefined;
          if (e) {
            edges.setFlow(e, base, from === e.a);
            edges.setPreview(e, 1);
            this.previewEdges.push(e);
            base += e.length;
          }
          prev = id;
        }
      }
    }
    if (!hovering) return this.onHover(null);
    this.stage.canvas.style.cursor = 'pointer';
    this.onHover(info);
  }

  /** Attach the detail card to a node (null when the card closes). */
  setPinned(n: TreeNode | null) {
    if (n === this.pinned) return;
    this.pinned = n;
    this.setHover(this.hovered, true);
  }

  /**
   * Allocate the shortest path to a node, or refund it if it is already taken. `quiet` holds back
   * the hover preview until the pointer moves on, for when the click landed on the node itself.
   */
  toggle(n: TreeNode, quiet = false): boolean {
    const b = this.build;
    if (!b.cls) {
      this.onNeedClass();
      return false;
    }
    if (quiet) this.quiet = n.id;
    const changed = b.allocated.has(n.id) ? b.deallocate(n.id) : b.allocate(n.id);
    if (!changed.length) {
      this.quiet = -1;
      this.onDenied(n);
    }
    this.setHover(this.hovered, true);
    return changed.length > 0;
  }

  // ------------------------------------------------------------------ input

  /**
   * A click opens the node's detail card. Clicking the node again while its card is open (so a
   * double-click from cold), or holding Shift, allocates or refunds it.
   */
  private click(n: TreeNode | null, quick: boolean) {
    if (!n) return this.onInspect(null);
    if (quick || n === this.pinned) this.toggle(n, true);
    else this.onInspect(n);
  }

  private bindInput() {
    const el = this.stage.canvas;
    const pts = new Map<number, { x: number; y: number }>();
    let down: { x: number; y: number } | null = null;
    let moved = false;
    let pinch: { cx: number; cy: number; d: number } | null = null;

    const local = (e: PointerEvent | WheelEvent | MouseEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const pinchState = () => {
      const [a, b] = [...pts.values()];
      return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    };

    el.addEventListener('pointerdown', (e) => {
      const p = local(e);
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, p);
      if (pts.size === 1 && e.button === 0) {
        down = p;
        moved = false;
        this.camera.dragStart(p.x, p.y);
      } else if (pts.size === 2) {
        this.camera.dragEnd();
        down = null;
        moved = true;
        pinch = pinchState();
      }
    });

    el.addEventListener('pointermove', (e) => {
      const p = local(e);
      this.pointer = p;
      if (pts.has(e.pointerId)) {
        pts.set(e.pointerId, p);
        if (pts.size === 2 && pinch) {
          const next = pinchState();
          this.camera.pinch(pinch.cx, pinch.cy, next.d / Math.max(pinch.d, 1), next.cx - pinch.cx, next.cy - pinch.cy);
          pinch = next;
          return;
        }
        if (down) {
          if (!moved && Math.hypot(p.x - down.x, p.y - down.y) > 4) {
            moved = true;
            this.dragging = true;
            this.setHover(null);
            el.style.cursor = 'grabbing';
          }
          if (moved) this.camera.dragMove(p.x, p.y);
        }
        return;
      }
      if (e.pointerType !== 'touch') this.setHover(this.pick(p.x, p.y));
    });

    const up = (e: PointerEvent) => {
      const had = pts.delete(e.pointerId);
      if (!had) return;
      pinch = null;
      if (pts.size === 0) {
        const p = local(e);
        const wasClick = down && !moved && e.type === 'pointerup';
        this.camera.dragEnd();
        this.dragging = false;
        down = null;
        el.style.cursor = '';
        if (wasClick) {
          // touch has no hover: the first tap opens the card (and shows the path), a second commits
          this.click(this.pick(p.x, p.y), e.shiftKey || e.metaKey);
        } else if (e.pointerType !== 'touch') this.setHover(this.pick(p.x, p.y));
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', (e) => {
      this.pointer = null;
      if (!pts.size && e.pointerType !== 'touch') this.setHover(null);
    });

    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const p = local(e);
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        // ctrlKey marks a trackpad pinch gesture, which reports much smaller deltas
        this.camera.wheel(p.x, p.y, e.deltaY * unit * (e.ctrlKey ? 0.011 : 0.0017));
      },
      { passive: false },
    );

    el.addEventListener('dblclick', (e) => {
      const p = local(e);
      if (this.pick(p.x, p.y)) return;
      this.camera.wheel(p.x, p.y, -0.9);
    });

    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const p = local(e);
      const n = this.pick(p.x, p.y);
      if (n) this.onContext(n, p.x, p.y);
    });
  }
}

function cellKey(cx: number, cy: number) {
  return (cx + 512) * 4096 + (cy + 512);
}
