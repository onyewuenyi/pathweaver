import type { RawClass, RawNode, RawOverride, RawTree } from './types';

export type NodeKind = 'normal' | 'notable' | 'keystone' | 'jewel' | 'mastery' | 'classStart' | 'ascStart';

export type FrameType =
  | 'normal'
  | 'notable'
  | 'keystone'
  | 'jewel'
  | 'ascNormal'
  | 'ascNotable'
  | 'ascMulti'
  | 'ascStart'
  | 'oracleNormal'
  | 'oracleNotable'
  | 'classStart';

/** Frame radius in world units (atlas px at the export's 0.5 scale == world radius). */
export const FRAME_RADIUS: Record<FrameType, number> = {
  normal: 51,
  notable: 76,
  keystone: 109,
  jewel: 76,
  ascNormal: 80,
  ascNotable: 103,
  ascMulti: 103,
  ascStart: 45,
  oracleNormal: 51,
  oracleNotable: 76,
  classStart: 120,
};

export interface TreeNode {
  id: number;
  /** Dense index, used as the GPU instance slot. */
  index: number;
  name: string;
  icon: string;
  stats: string[];
  /** Alternative effects of a node whose result depends on a choice made elsewhere in its tree. */
  variants: string[][];
  flavour: string[];
  x: number;
  y: number;
  group: number;
  kind: NodeKind;
  frame: FrameType;
  /** Hit / draw radius in world units. */
  radius: number;
  /** Uniform scale applied to ascendancy trees so they fit inside the hub. */
  scale: number;
  ascendancy: string | null;
  classStarts: number[];
  isFree: boolean;
  isAttribute: boolean;
  isMultipleChoice: boolean;
  isMultipleChoiceOption: boolean;
  multipleChoiceParent: number | null;
  masteryArt: string | null;
  unlockAscendancy: string | null;
  attr: { str: number; dex: number; int: number };
  grantedPoints: number;
  /** Undirected neighbours used for pathing (decorative masteries excluded). */
  adj: number[];
  /** Lower-cased text used by search. */
  search: string;
}

export type EdgeShape =
  | { type: 'line' }
  | { type: 'arc'; cx: number; cy: number; r: number; a0: number; sweep: number };

export interface TreeEdge {
  index: number;
  a: number;
  b: number;
  shape: EdgeShape;
  ascendancy: string | null;
  hidden: boolean;
  length: number;
  scale: number;
}

export interface Ascendancy {
  id: string;
  name: string;
  classIndex: number;
  /** Frame index in the class background atlas (Class1..n). */
  artIndex: number;
  flavour: string;
  colour: string;
  startNode: number;
  nodes: number[];
}

export interface ClassInfo {
  index: number;
  name: string;
  attrs: { str: number; dex: number; int: number };
  startNode: number;
  ascendancies: Ascendancy[];
  overrides: Map<number, RawOverride>;
}

export interface TreeModel {
  nodes: Map<number, TreeNode>;
  nodeList: TreeNode[];
  edges: TreeEdge[];
  edgeByPair: Map<string, TreeEdge>;
  /** Edge indices touching each node id. */
  edgesOf: Map<number, number[]>;
  classes: ClassInfo[];
  ascendancies: Map<string, Ascendancy>;
  attributeOverrides: { str: RawOverride; dex: RawOverride; int: RawOverride } | null;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  /** Decorative mastery sigils with the nodes of their cluster. */
  masteries: { node: TreeNode; members: number[] }[];
}

/** Ascendancy trees are drawn inside the central hub, as in game. */
export const HUB_RADIUS = 1500;
const ASC_FIT_RADIUS = 1130;

export const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** Strip GGG markup: "[Hit|Hits]" -> "Hits", "[Strength]" -> "Strength", "<underline>{X}" -> "X". */
export function cleanStat(s: string): string {
  return s
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/<\w+>\{([^}]*)\}/g, '$1');
}

function kindOf(n: RawNode): NodeKind {
  if (n.classStartIndex) return 'classStart';
  if (n.isAscendancyStart) return 'ascStart';
  if (n.isMastery) return 'mastery';
  if (n.isKeystone) return 'keystone';
  if (n.isJewelSocket) return 'jewel';
  if (n.isNotable) return 'notable';
  return 'normal';
}

function frameOf(n: RawNode, kind: NodeKind): FrameType {
  if (kind === 'classStart') return 'classStart';
  if (kind === 'ascStart') return 'ascStart';
  if (n.ascendancyId) {
    if (n.isMultipleChoice || n.isMultipleChoiceOption) return 'ascMulti';
    return n.isNotable ? 'ascNotable' : 'ascNormal';
  }
  if (kind === 'keystone') return 'keystone';
  if (kind === 'jewel') return 'jewel';
  if (n.unlockConstraint?.ascendancy) return n.isNotable ? 'oracleNotable' : 'oracleNormal';
  return kind === 'notable' ? 'notable' : 'normal';
}

function arcBetween(cx: number, cy: number, ax: number, ay: number, bx: number, by: number): EdgeShape {
  const r = Math.hypot(ax - cx, ay - cy);
  const a0 = Math.atan2(ay - cy, ax - cx);
  const a1 = Math.atan2(by - cy, bx - cx);
  let sweep = a1 - a0;
  while (sweep > Math.PI) sweep -= Math.PI * 2;
  while (sweep < -Math.PI) sweep += Math.PI * 2;
  return { type: 'arc', cx, cy, r, a0, sweep };
}

/** Point at t∈[0,1] along an edge, measured from node `from`. */
export function pointOnEdge(e: TreeEdge, nodes: Map<number, TreeNode>, from: number, t: number, out = { x: 0, y: 0 }) {
  const tt = from === e.a ? t : 1 - t;
  if (e.shape.type === 'arc') {
    const ang = e.shape.a0 + e.shape.sweep * tt;
    out.x = e.shape.cx + Math.cos(ang) * e.shape.r;
    out.y = e.shape.cy + Math.sin(ang) * e.shape.r;
  } else {
    const a = nodes.get(e.a)!;
    const b = nodes.get(e.b)!;
    out.x = a.x + (b.x - a.x) * tt;
    out.y = a.y + (b.y - a.y) * tt;
  }
  return out;
}

export function buildModel(raw: RawTree): TreeModel {
  // Named ascendancies only: the export also carries unnamed placeholder trees.
  const ascMeta = new Map<string, { classIndex: number; slot: number; raw: RawClass['ascendancies'][number] }>();
  raw.classes.forEach((c, classIndex) =>
    c.ascendancies.forEach((a, slot) => {
      if (a.name) ascMeta.set(a.id, { classIndex, slot, raw: a });
    }),
  );

  // Work out how to move each ascendancy tree into the hub.
  const ascBox = new Map<string, { minX: number; minY: number; maxX: number; maxY: number }>();
  for (const n of Object.values(raw.nodes)) {
    if (!n.ascendancyId || !ascMeta.has(n.ascendancyId) || n.x === undefined || n.y === undefined) continue;
    const b = ascBox.get(n.ascendancyId) ?? { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    b.minX = Math.min(b.minX, n.x); b.maxX = Math.max(b.maxX, n.x);
    b.minY = Math.min(b.minY, n.y); b.maxY = Math.max(b.maxY, n.y);
    ascBox.set(n.ascendancyId, b);
  }
  const ascXf = new Map<string, { cx: number; cy: number; s: number }>();
  for (const [id, b] of ascBox) {
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    let far = 0;
    for (const n of Object.values(raw.nodes)) {
      if (n.ascendancyId === id && n.x !== undefined && n.y !== undefined) far = Math.max(far, Math.hypot(n.x - cx, n.y - cy));
    }
    ascXf.set(id, { cx, cy, s: Math.min(1, ASC_FIT_RADIUS / (far + 110)) });
  }
  const place = (asc: string | null, x: number, y: number) => {
    const t = asc ? ascXf.get(asc) : undefined;
    return t ? { x: (x - t.cx) * t.s, y: (y - t.cy) * t.s } : { x, y };
  };

  const nodes = new Map<number, TreeNode>();
  const nodeList: TreeNode[] = [];
  for (const [key, n] of Object.entries(raw.nodes)) {
    if (key === 'root' || n.x === undefined || n.y === undefined) continue;
    if (n.isBlighted) continue; // anoint-only notables, never placed on the tree
    if (n.ascendancyId && !ascMeta.has(n.ascendancyId)) continue;
    const id = Number(key);
    const stats = n.stats ?? [];
    const variants = (n.variantEffects ?? []).map((v) => v.stats ?? []).filter((v) => v.length);
    const kind = kindOf(n);
    const frame = frameOf(n, kind);
    const asc = n.ascendancyId ?? null;
    const scale = asc ? ascXf.get(asc)!.s : 1;
    const p = place(asc, n.x, n.y);
    const node: TreeNode = {
      id,
      index: nodeList.length,
      name: n.name ?? '',
      icon: n.icon ?? '',
      stats,
      variants,
      flavour: n.flavourText ?? [],
      x: p.x,
      y: p.y,
      group: n.group,
      kind,
      frame,
      radius: FRAME_RADIUS[frame] * scale,
      scale,
      ascendancy: asc,
      classStarts: n.classStartIndex ?? [],
      isFree: !!n.isFree,
      isAttribute: !!n.isGenericAttribute,
      isMultipleChoice: !!n.isMultipleChoice,
      isMultipleChoiceOption: !!n.isMultipleChoiceOption,
      multipleChoiceParent: n.multipleChoiceParent ?? null,
      masteryArt: n.activeEffectImage ?? null,
      unlockAscendancy: n.unlockConstraint?.ascendancy ?? null,
      attr: { str: n.grantedStrength ?? 0, dex: n.grantedDexterity ?? 0, int: n.grantedIntelligence ?? 0 },
      grantedPoints: n.grantedPassivePoints ?? 0,
      adj: [],
      search: [n.name ?? '', ...stats.map(cleanStat), ...variants.flat().map(cleanStat)].join('\n').toLowerCase(),
    };
    nodes.set(id, node);
    nodeList.push(node);
  }

  // Explicit arc data from the export, keyed by node pair.
  const explicit = new Map<string, { cx: number; cy: number; orbit: number }>();
  for (const [key, n] of Object.entries(raw.nodes)) {
    for (const c of n.connections ?? []) {
      explicit.set(pairKey(Number(key), Number(c.to)), { cx: c.orbitX, cy: c.orbitY, orbit: c.orbit });
    }
  }

  const edges: TreeEdge[] = [];
  const edgeByPair = new Map<string, TreeEdge>();
  const edgesOf = new Map<number, number[]>();
  for (const [key, n] of Object.entries(raw.nodes)) {
    const a = nodes.get(Number(key));
    if (!a) continue;
    for (const other of n.out) {
      const b = nodes.get(Number(other));
      if (!b) continue;
      const pk = pairKey(a.id, b.id);
      if (edgeByPair.has(pk)) continue;
      if (a.kind === 'mastery' || b.kind === 'mastery') continue;
      if (a.kind === 'classStart' && b.kind === 'classStart') continue;
      if (a.ascendancy !== b.ascendancy) continue; // class start <-> ascendancy start links are implicit

      const ra = raw.nodes[String(a.id)];
      const rb = raw.nodes[String(b.id)];
      let shape: EdgeShape = { type: 'line' };
      const ex = explicit.get(pk);
      if (ex && ex.orbit > 0) {
        const c = place(a.ascendancy, ex.cx, ex.cy);
        shape = arcBetween(c.x, c.y, a.x, a.y, b.x, b.y);
      } else if (!ex && a.group === b.group && ra.orbit === rb.orbit && ra.orbit > 0) {
        const g = raw.groups[String(a.group)];
        const c = place(a.ascendancy, g.x, g.y);
        shape = arcBetween(c.x, c.y, a.x, a.y, b.x, b.y);
      }

      const edge: TreeEdge = {
        index: edges.length,
        a: a.id,
        b: b.id,
        shape,
        ascendancy: a.ascendancy,
        hidden: !!(ra.hideConnection || rb.hideConnection),
        length: 0,
        scale: a.scale,
      };
      edge.length = shape.type === 'arc' ? Math.abs(shape.sweep) * shape.r : Math.hypot(b.x - a.x, b.y - a.y);
      edges.push(edge);
      edgeByPair.set(pk, edge);
      a.adj.push(b.id);
      b.adj.push(a.id);
      for (const id of [a.id, b.id]) {
        if (!edgesOf.has(id)) edgesOf.set(id, []);
        edgesOf.get(id)!.push(edge.index);
      }
    }
  }

  // Classes and their ascendancies.
  const ascNodes = new Map<string, number[]>();
  for (const n of nodeList) {
    if (!n.ascendancy) continue;
    if (!ascNodes.has(n.ascendancy)) ascNodes.set(n.ascendancy, []);
    ascNodes.get(n.ascendancy)!.push(n.id);
  }
  const startByIndex = new Map<number, number>();
  for (const n of nodeList) for (const ci of n.classStarts) startByIndex.set(ci, n.id);

  const ascendancies = new Map<string, Ascendancy>();
  const classes: ClassInfo[] = raw.classes.map((c, index) => {
    const overrides = new Map<number, RawOverride>();
    for (const [from, to] of Object.entries(c.overridePairs ?? {})) {
      const o = raw.skillOverrides[String(to)];
      if (o) overrides.set(Number(from), o);
    }
    const info: ClassInfo = {
      index,
      name: c.name,
      attrs: { str: c.base_str, dex: c.base_dex, int: c.base_int },
      startNode: startByIndex.get(index) ?? -1,
      ascendancies: [],
      overrides,
    };
    c.ascendancies.forEach((a, slot) => {
      const ids = ascNodes.get(a.id);
      if (!a.name || !ids?.length) return;
      const start = ids.find((id) => nodes.get(id)!.kind === 'ascStart');
      if (start === undefined) return;
      const asc: Ascendancy = {
        id: a.id,
        name: a.name,
        classIndex: index,
        artIndex: slot + 1,
        flavour: a.flavourText ?? '',
        colour: a.flavourTextColour ? `#${a.flavourTextColour}` : '#e8d7a8',
        startNode: start,
        nodes: ids,
      };
      info.ascendancies.push(asc);
      ascendancies.set(a.id, asc);
    });
    return info;
  });

  const ov = Object.values(raw.skillOverrides);
  // prefix match: the export spells one of these ids with a trailing underscore
  const find = (id: string) => ov.find((o) => o.id.startsWith(id));
  const str = find('generic_attribute_strength');
  const dex = find('generic_attribute_dexterity');
  const int = find('generic_attribute_intelligence');

  const byGroup = new Map<number, number[]>();
  for (const n of nodeList) {
    if (n.kind === 'mastery') continue;
    if (!byGroup.has(n.group)) byGroup.set(n.group, []);
    byGroup.get(n.group)!.push(n.id);
  }
  const masteries: TreeModel['masteries'] = [];
  for (const n of nodeList) {
    if (n.kind === 'mastery' && n.masteryArt) masteries.push({ node: n, members: byGroup.get(n.group) ?? [] });
  }

  // Bounds of what is actually drawn (ascendancies now live in the hub).
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const n of nodeList) {
    bounds.minX = Math.min(bounds.minX, n.x); bounds.maxX = Math.max(bounds.maxX, n.x);
    bounds.minY = Math.min(bounds.minY, n.y); bounds.maxY = Math.max(bounds.maxY, n.y);
  }

  return {
    nodes,
    nodeList,
    edges,
    edgeByPair,
    edgesOf,
    classes,
    ascendancies,
    attributeOverrides: str && dex && int ? { str, dex, int } : null,
    bounds,
    masteries,
  };
}

export async function loadModel(url = 'tree/data.json'): Promise<TreeModel> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load tree data (${res.status})`);
  return buildModel((await res.json()) as RawTree);
}
