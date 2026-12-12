import type { Ascendancy, ClassInfo, TreeModel, TreeNode } from '../data/model';
import type { RawOverride } from '../data/types';
import { cloneLoadout, emptyLoadout, MAX_STAGES, packLoadout, QUEST_POINTS, unpackLoadout, type Loadout } from './loadout';

export type Attr = 'str' | 'dex' | 'int';

export type BuildEvent =
  | { type: 'allocate'; nodes: number[] }
  | { type: 'deallocate'; nodes: number[] }
  | { type: 'class'; prevClass: number; prevAsc: string | null }
  | { type: 'ascendancy'; prev: string | null }
  | { type: 'attr'; node: number }
  | { type: 'loadout' }
  | { type: 'load' };

interface Snapshot {
  classIndex: number;
  ascId: string | null;
  allocated: number[];
  attrs: [number, Attr][];
  loadout: Loadout;
}

export interface NodeView {
  name: string;
  icon: string;
  stats: string[];
  attr: { str: number; dex: number; int: number };
}

function fromOverride(o: RawOverride): NodeView {
  return {
    name: o.name,
    icon: o.icon,
    stats: o.stats,
    attr: { str: o.grantedStrength ?? 0, dex: o.grantedDexterity ?? 0, int: o.grantedIntelligence ?? 0 },
  };
}

export const MAIN_POINTS = 123;
export const ASC_POINTS = 8;

export class Build {
  classIndex = -1;
  ascId: string | null = null;
  readonly allocated = new Set<number>();
  readonly attrChoice = new Map<number, Attr>();
  /** Name, level, skills, gear and notes: shared in the same link as the tree. */
  loadout: Loadout = emptyLoadout();
  private lastLoadoutEdit = { key: '', at: 0 };

  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private listeners = new Set<(e: BuildEvent) => void>();

  constructor(readonly model: TreeModel) {}

  on(fn: (e: BuildEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: BuildEvent) {
    this.costCache = null;
    for (const fn of this.listeners) fn(e);
  }

  get cls(): ClassInfo | null {
    return this.model.classes[this.classIndex] ?? null;
  }

  get asc(): Ascendancy | null {
    return this.ascId ? this.model.ascendancies.get(this.ascId) ?? null : null;
  }

  /**
   * Node as this build sees it. Classes that share a start swap some nearby nodes for their own
   * versions, and an allocated attribute node becomes whichever attribute was chosen for it.
   */
  view(n: TreeNode): NodeView {
    const o = this.cls?.overrides.get(n.id);
    if (o) return fromOverride(o);
    if (n.isAttribute && this.allocated.has(n.id) && this.model.attributeOverrides) {
      return fromOverride(this.model.attributeOverrides[this.attrChoice.get(n.id) ?? this.defaultAttr()]);
    }
    return { name: n.name, icon: n.icon, stats: n.stats, attr: n.attr };
  }

  defaultAttr(): Attr {
    const c = this.cls;
    if (!c) return 'str';
    const { str, dex, int } = c.attrs;
    return str >= dex && str >= int ? 'str' : dex >= int ? 'dex' : 'int';
  }

  // ---------- points ----------

  pointsUsed() {
    let main = 0;
    let asc = 0;
    for (const id of this.allocated) {
      const n = this.model.nodes.get(id)!;
      if (n.kind === 'classStart' || n.kind === 'ascStart' || n.isFree) continue;
      if (n.ascendancy) asc++;
      else main++;
    }
    return { main, asc };
  }

  pointsTotal() {
    let bonus = 0;
    for (const id of this.allocated) bonus += this.model.nodes.get(id)!.grantedPoints;
    // one point per level after the first, plus the campaign's quest rewards (123 at level 100)
    const main = Math.min(MAIN_POINTS, this.loadout.level - 1 + QUEST_POINTS);
    return { main: main + bonus, asc: ASC_POINTS };
  }

  // ---------- graph rules ----------

  private roots(): number[] {
    const r: number[] = [];
    if (this.cls) r.push(this.cls.startNode);
    if (this.asc) r.push(this.asc.startNode);
    return r;
  }

  /** Whether `n` exists in the tree for the current class/ascendancy. */
  isAvailable(n: TreeNode): boolean {
    if (n.kind === 'mastery') return false;
    if (n.ascendancy) return n.ascendancy === this.ascId;
    if (n.unlockAscendancy && n.unlockAscendancy !== this.ascId) return false;
    if (n.kind === 'classStart') return !!this.cls && n.id === this.cls.startNode;
    return true;
  }

  private traversable(n: TreeNode, domain: string | null): boolean {
    if (!this.isAvailable(n)) return false;
    return (n.ascendancy ?? null) === domain;
  }

  /** Shortest list of unallocated nodes to take to reach `target`, nearest first; null if unreachable. */
  pathTo(targetId: number): number[] | null {
    const target = this.model.nodes.get(targetId);
    if (!target || this.allocated.has(targetId) || !this.cls) return null;
    if (!this.isAvailable(target)) return null;

    if (target.isMultipleChoiceOption) {
      const parent = target.multipleChoiceParent;
      return parent !== null && this.allocated.has(parent) ? [targetId] : null;
    }

    const domain = target.ascendancy ?? null;
    const prev = new Map<number, number>();
    const queue: number[] = [];
    for (const id of this.allocated) {
      const n = this.model.nodes.get(id)!;
      if ((n.ascendancy ?? null) !== domain) continue;
      prev.set(id, -1);
      queue.push(id);
    }
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi];
      if (cur === targetId) break;
      for (const nb of this.model.nodes.get(cur)!.adj) {
        if (prev.has(nb)) continue;
        const nn = this.model.nodes.get(nb)!;
        if (!this.traversable(nn, domain)) continue;
        prev.set(nb, cur);
        queue.push(nb);
      }
    }
    if (!prev.has(targetId)) return null;
    const path: number[] = [];
    for (let c = targetId; c !== -1 && !this.allocated.has(c); c = prev.get(c)!) path.push(c);
    return path.reverse();
  }

  private costCache: Map<number, number> | null = null;

  /** Points needed to take every reachable node, found in one sweep outward from the build. */
  private costs(): Map<number, number> {
    if (this.costCache) return this.costCache;
    const cost = new Map<number, number>();
    const queue: number[] = [];
    for (const id of this.allocated) {
      cost.set(id, 0);
      queue.push(id);
    }
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = this.model.nodes.get(queue[qi])!;
      const domain = cur.ascendancy ?? null;
      const c = cost.get(cur.id)!;
      for (const nb of cur.adj) {
        if (cost.has(nb)) continue;
        const nn = this.model.nodes.get(nb)!;
        if (!this.traversable(nn, domain)) continue;
        cost.set(nb, c + (nn.isFree ? 0 : 1));
        queue.push(nb);
      }
    }
    return (this.costCache = cost);
  }

  /**
   * Points it would take to allocate `n` along the shortest path: 0 when it is already taken,
   * null when it cannot be reached. Cheap to call for many nodes: the tree is swept once per
   * change to the build.
   */
  costOf(n: TreeNode): number | null {
    if (this.allocated.has(n.id)) return 0;
    if (!this.cls || !this.isAvailable(n)) return null;
    if (n.isMultipleChoiceOption) {
      const parent = n.multipleChoiceParent;
      return parent !== null && this.allocated.has(parent) ? (n.isFree ? 0 : 1) : null;
    }
    return this.costs().get(n.id) ?? null;
  }

  /** Allocated nodes that become disconnected (including `id`) if `id` is refunded. */
  orphansOf(id: number): number[] {
    if (!this.allocated.has(id)) return [];
    const n = this.model.nodes.get(id)!;
    if (n.kind === 'classStart' || n.kind === 'ascStart') return [];
    const reach = new Set<number>();
    const queue = this.roots().filter((r) => this.allocated.has(r));
    for (const r of queue) reach.add(r);
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi];
      const node = this.model.nodes.get(cur)!;
      for (const nb of node.adj) {
        if (nb === id || reach.has(nb) || !this.allocated.has(nb)) continue;
        reach.add(nb);
        queue.push(nb);
      }
      // Multiple-choice options hang off their parent without an edge.
      if (node.isMultipleChoice) {
        for (const a of this.allocated) {
          const an = this.model.nodes.get(a)!;
          if (an.multipleChoiceParent === cur && !reach.has(a) && a !== id) {
            reach.add(a);
            queue.push(a);
          }
        }
      }
    }
    const lost = [...this.allocated].filter((a) => !reach.has(a));
    // Order by BFS distance from the refunded node so the un-lighting cascades outward.
    const dist = new Map<number, number>([[id, 0]]);
    const q2 = [id];
    const lostSet = new Set(lost);
    for (let qi = 0; qi < q2.length; qi++) {
      for (const nb of this.model.nodes.get(q2[qi])!.adj) {
        if (!lostSet.has(nb) || dist.has(nb)) continue;
        dist.set(nb, dist.get(q2[qi])! + 1);
        q2.push(nb);
      }
    }
    return lost.sort((a, b) => (dist.get(a) ?? 99) - (dist.get(b) ?? 99));
  }

  // ---------- mutations ----------

  private snapshot(): Snapshot {
    return {
      classIndex: this.classIndex,
      ascId: this.ascId,
      allocated: [...this.allocated],
      attrs: [...this.attrChoice],
      loadout: cloneLoadout(this.loadout),
    };
  }

  private commit() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  setClass(index: number) {
    if (index === this.classIndex) return;
    this.commit();
    const prevClass = this.classIndex;
    const prevAsc = this.ascId;
    this.classIndex = index;
    this.ascId = null;
    this.allocated.clear();
    this.attrChoice.clear();
    // stages are trees of the old class
    this.loadout.stages = [];
    this.loadout.stage = 0;
    const c = this.cls;
    if (c && c.startNode >= 0) this.allocated.add(c.startNode);
    this.emit({ type: 'class', prevClass, prevAsc });
  }

  setAscendancy(id: string | null) {
    if (id === this.ascId || !this.cls) return;
    if (id && !this.cls.ascendancies.some((a) => a.id === id)) return;
    this.commit();
    const prev = this.ascId;
    for (const a of [...this.allocated]) {
      const n = this.model.nodes.get(a)!;
      if (n.ascendancy || n.unlockAscendancy) this.allocated.delete(a);
    }
    this.ascId = id;
    if (this.asc) this.allocated.add(this.asc.startNode);
    this.emit({ type: 'ascendancy', prev });
  }

  allocate(targetId: number): number[] {
    const path = this.pathTo(targetId);
    if (!path?.length) return [];
    this.commit();
    const target = this.model.nodes.get(targetId)!;
    if (target.isMultipleChoiceOption) {
      for (const a of [...this.allocated]) {
        if (this.model.nodes.get(a)!.multipleChoiceParent === target.multipleChoiceParent) this.allocated.delete(a);
      }
    }
    for (const id of path) {
      this.allocated.add(id);
      const n = this.model.nodes.get(id)!;
      if (n.isAttribute && !this.attrChoice.has(id)) this.attrChoice.set(id, this.defaultAttr());
    }
    this.emit({ type: 'allocate', nodes: path });
    return path;
  }

  deallocate(id: number): number[] {
    const lost = this.orphansOf(id);
    if (!lost.length) return [];
    this.commit();
    for (const l of lost) {
      this.allocated.delete(l);
      this.attrChoice.delete(l);
    }
    this.emit({ type: 'deallocate', nodes: lost });
    return lost;
  }

  setAttr(id: number, attr: Attr) {
    if (!this.allocated.has(id) || this.attrChoice.get(id) === attr) return;
    this.commit();
    this.attrChoice.set(id, attr);
    this.emit({ type: 'attr', node: id });
  }

  /** How many allocated attribute nodes currently grant each attribute. */
  attrNodes(): Record<Attr, number[]> {
    const out: Record<Attr, number[]> = { str: [], dex: [], int: [] };
    for (const id of this.allocated) {
      if (this.model.nodes.get(id)!.isAttribute) out[this.attrChoice.get(id) ?? this.defaultAttr()].push(id);
    }
    return out;
  }

  /** Switch one attribute node to `to`, taking it from whichever other attribute has more of them. */
  shiftAttr(to: Attr): boolean {
    const by = this.attrNodes();
    const from = (['str', 'dex', 'int'] as Attr[]).filter((a) => a !== to).sort((a, b) => by[b].length - by[a].length)[0];
    const id = by[from][by[from].length - 1];
    if (id === undefined) return false;
    this.setAttr(id, to);
    return true;
  }

  /**
   * Change the loadout. Edits that share a `merge` key and follow each other closely (typing a
   * name, say) make one undo step rather than one per keystroke.
   */
  updateLoadout(change: (l: Loadout) => void, merge = '') {
    const now = performance.now();
    const same = merge && this.lastLoadoutEdit.key === merge && now - this.lastLoadoutEdit.at < 1500;
    if (!same) this.commit();
    this.lastLoadoutEdit = { key: merge, at: now };
    change(this.loadout);
    this.emit({ type: 'loadout' });
  }

  resetPoints() {
    if (!this.cls) return;
    this.commit();
    this.allocated.clear();
    this.attrChoice.clear();
    this.allocated.add(this.cls.startNode);
    if (this.asc) this.allocated.add(this.asc.startNode);
    this.emit({ type: 'load' });
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snapshot());
    this.restore(s);
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snapshot());
    this.restore(s);
  }

  private restore(s: Snapshot) {
    this.classIndex = s.classIndex;
    this.ascId = s.ascId;
    this.allocated.clear();
    for (const a of s.allocated) this.allocated.add(a);
    this.attrChoice.clear();
    for (const [k, v] of s.attrs) this.attrChoice.set(k, v);
    this.loadout = cloneLoadout(s.loadout);
    this.lastLoadoutEdit = { key: '', at: 0 };
    this.emit({ type: 'load' });
  }

  // ---------- sharing ----------

  /** The allocated nodes (with attribute choices) as the share link's `n` value. */
  nodesCode(): string {
    const ids = [...this.allocated].sort((a, b) => a - b);
    const bytes = new Uint8Array(ids.length * 3);
    ids.forEach((id, i) => {
      const attr = this.attrChoice.get(id);
      bytes[i * 3] = id >> 8;
      bytes[i * 3 + 1] = id & 0xff;
      bytes[i * 3 + 2] = attr === 'str' ? 1 : attr === 'dex' ? 2 : attr === 'int' ? 3 : 0;
    });
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** Replace the allocated nodes with a `n` value; false if it cannot be read. Emits nothing. */
  private applyNodes(n: string): boolean {
    let bytes: Uint8Array;
    try {
      const bin = atob(n.replace(/-/g, '+').replace(/_/g, '/'));
      bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    } catch {
      return false;
    }
    this.allocated.clear();
    this.attrChoice.clear();
    for (let i = 0; i + 2 < bytes.length; i += 3) {
      const id = (bytes[i] << 8) | bytes[i + 1];
      const node = this.model.nodes.get(id);
      if (!node || (node.ascendancy && node.ascendancy !== this.ascId)) continue;
      this.allocated.add(id);
      const attr = (['', 'str', 'dex', 'int'] as const)[bytes[i + 2]];
      if (attr) this.attrChoice.set(id, attr);
    }
    if (this.cls) this.allocated.add(this.cls.startNode);
    if (this.asc) this.allocated.add(this.asc.startNode);
    return true;
  }

  encode(): string {
    if (!this.cls) return '';
    const p = new URLSearchParams({ c: String(this.classIndex) });
    if (this.ascId) p.set('a', this.ascId);
    p.set('n', this.nodesCode());
    const x = packLoadout(this.loadout);
    if (x) p.set('x', x);
    return p.toString();
  }

  /** Replace the build with a share code, keeping the change on the undo stack. */
  load(code: string): boolean {
    const before = this.snapshot();
    const undo = [...this.undoStack];
    if (!this.decode(code, true)) return false;
    this.undoStack = [...undo, before].slice(-200);
    this.redoStack.length = 0;
    this.emit({ type: 'load' });
    return true;
  }

  decode(hash: string, quiet = false): boolean {
    const p = new URLSearchParams(hash.replace(/^#/, ''));
    const c = Number(p.get('c'));
    if (!p.has('c') || !this.model.classes[c]) return false;
    const a = p.get('a');
    const prev = { classIndex: this.classIndex, ascId: this.ascId };
    this.classIndex = c;
    this.ascId = a && this.model.ascendancies.get(a)?.classIndex === c ? a : null;
    if (!this.applyNodes(p.get('n') ?? '')) {
      Object.assign(this, prev);
      return false;
    }
    this.loadout = unpackLoadout(p.get('x'));
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    if (!quiet) this.emit({ type: 'load' });
    return true;
  }

  // ---------- stages: several trees along the way

  /** Make the tree a stage of a plan: the first call turns the one tree into two stages. */
  addStage(): boolean {
    const l = this.loadout;
    if (!this.cls || l.stages.length >= MAX_STAGES) return false;
    this.commit();
    if (!l.stages.length) {
      l.stages.push({ name: 'Stage 1', level: l.level, code: '', notes: '' });
      l.stage = 0;
    }
    // the new stage starts as a copy of the one it follows, ready to grow from
    l.stages[l.stage].code = this.nodesCode();
    const at = l.stage + 1;
    l.stages.splice(at, 0, { name: `Stage ${l.stages.length + 1}`, level: l.level, code: '', notes: '' });
    l.stage = at;
    this.emit({ type: 'loadout' });
    return true;
  }

  switchStage(i: number) {
    const l = this.loadout;
    if (i === l.stage || !l.stages[i]) return;
    this.commit();
    l.stages[l.stage] = { ...l.stages[l.stage], level: l.level, code: this.nodesCode() };
    this.applyNodes(l.stages[i].code);
    l.stage = i;
    l.level = l.stages[i].level;
    l.stages[i].code = '';
    this.emit({ type: 'load' });
  }

  removeStage(i: number) {
    const l = this.loadout;
    if (!l.stages[i]) return;
    this.commit();
    if (i === l.stage) {
      // show the stage next to it instead
      const next = i > 0 ? i - 1 : 1;
      if (l.stages[next]) {
        this.applyNodes(l.stages[next].code);
        l.level = l.stages[next].level;
        l.stages[next].code = '';
      }
      l.stage = next > i ? i : next;
    } else if (i < l.stage) l.stage--;
    l.stages.splice(i, 1);
    // one stage left is just a tree again
    if (l.stages.length === 1) {
      l.stages = [];
      l.stage = 0;
    }
    this.emit({ type: 'load' });
  }

  renameStage(i: number, name: string) {
    const st = this.loadout.stages[i];
    if (!st || st.name === name) return;
    this.updateLoadout((l) => (l.stages[i].name = name.slice(0, 30)), `stage-name:${i}`);
  }

  /** A tree-only share code for one stage, for comparing it with the tree on screen. */
  stageCode(i: number): string {
    const l = this.loadout;
    const p = new URLSearchParams({ c: String(this.classIndex) });
    if (this.ascId) p.set('a', this.ascId);
    p.set('n', i === l.stage || !l.stages[i] ? this.nodesCode() : l.stages[i].code);
    return p.toString();
  }

  /** The nodes a stage holds (the live tree for the active one). */
  stageNodes(i: number): Set<number> {
    const l = this.loadout;
    if (i === l.stage || !l.stages[i]) return new Set(this.allocated);
    const probe = new Build(this.model);
    probe.classIndex = this.classIndex;
    probe.ascId = this.ascId;
    probe.applyNodes(l.stages[i].code);
    return probe.allocated;
  }

  /** Points each stage spends, for the stage strip. */
  stagePoints(i: number): number {
    const l = this.loadout;
    if (i === l.stage) {
      const u = this.pointsUsed();
      return u.main + u.asc;
    }
    const probe = new Build(this.model);
    probe.classIndex = this.classIndex;
    probe.ascId = this.ascId;
    probe.applyNodes(l.stages[i]?.code ?? '');
    const u = probe.pointsUsed();
    return u.main + u.asc;
  }
}
