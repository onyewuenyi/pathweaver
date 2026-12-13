import { decompressSync, strFromU8 } from 'fflate';
import type { Catalog, Gem } from '../data/catalog';
import type { TreeModel } from '../data/model';
import { Build, type Attr } from './build';
import { ItemIndex, parsePobItem, type ItemText } from './itemtext';
import { emptyLoadout, MAX_GEM_LEVEL, MAX_LEVEL, MAX_QUALITY, MAX_SKILLS, MAX_STAGES, MAX_SUPPORTS, QUEST_POINTS, type SkillGroup, type SlotId } from './loadout';

/**
 * Builds from Path of Building (the PoE2 fork). Its "Export" code is the build's XML, deflated
 * and written in URL-safe base64:
 *
 *   <PathOfBuilding2>
 *     <Build level className ascendClassName/>
 *     <Tree activeSpec><Spec title nodes="1,2,3">
 *       <Sockets><Socket nodeId itemId/></Sockets>
 *       <Overrides><AttributeOverride strNodes dexNodes intNodes/></Overrides></Spec></Tree>
 *     <Skills activeSkillSet><SkillSet id><Skill enabled source><Gem nameSpec gemId level quality/></Skill></SkillSet></Skills>
 *     <Items activeItemSet><Item id>the item's text</Item><ItemSet id><Slot name itemId/></ItemSet></Items>
 *     <Notes>…</Notes>
 *   </PathOfBuilding2>
 *
 * Everything the planner has a place for is carried over; what it cannot place is named in
 * `missed`, so the reader is told rather than left to find the gap.
 */

export interface PobImport {
  /** the build as a Pathweaver share code */
  code: string;
  points: number;
  skills: number;
  items: number;
  stages: number;
  /** gems and items the build names that this planner's data does not have: left out */
  missed: string[];
  /** uniques the data does not have, carried over as their base type with their modifiers */
  asBase: string[];
}

export type PobFailure = 'not-pob' | 'poe1' | 'class';

/** A PoB code is a zlib stream in base64, so it opens with "e" and runs long with no punctuation. */
export function looksLikePob(text: string): boolean {
  const t = text.trim();
  return t.length > 120 && /^e[A-Za-z0-9_\-+/=\s]+$/.test(t);
}

/** Sites that host PoB builds behind a link: the link is not the build, its code is. */
export function isPobSiteLink(text: string): boolean {
  return /^https?:\/\/(www\.)?(pobb\.in|poe\.ninja\/poe2\/pob|maxroll\.gg\/poe2\/pob)\b/i.test(text.trim());
}

function decodeXml(text: string): Document | null {
  try {
    const bin = atob(text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'));
    const xml = strFromU8(decompressSync(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    return doc.querySelector('parsererror') ? null : doc;
  } catch {
    return null;
  }
}

const kids = (el: Element | null | undefined, tag: string) => (el ? [...el.children].filter((c) => c.tagName === tag) : []);
const kid = (el: Element | null | undefined, tag: string) => kids(el, tag)[0] ?? null;
const ids = (list: string | null | undefined) => (list ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
const key = (s: string) => s.trim().toLowerCase();
/** An <Item>'s own text, without its child elements. */
const textOf = (el: Element) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('\n');

/** The one a 1-based index or an id attribute points at, else the first. */
function chosen(list: Element[], which: string | null | undefined, by: 'index' | 'id'): Element | null {
  if (by === 'id') return list.find((e) => e.getAttribute('id') === which) ?? list[0] ?? null;
  return list[Number(which) - 1] ?? list[0] ?? null;
}

const SLOT_OF: Record<string, SlotId> = {
  'Weapon 1': 'weapon',
  'Weapon 2': 'offhand',
  'Weapon 1 Swap': 'weaponB',
  'Weapon 2 Swap': 'offhandB',
  Helmet: 'helmet',
  'Body Armour': 'body',
  Gloves: 'gloves',
  Boots: 'boots',
  Amulet: 'amulet',
  'Ring 1': 'ring1',
  'Ring 2': 'ring2',
  Belt: 'belt',
  'Flask 1': 'flask1',
  'Flask 2': 'flask2',
  'Charm 1': 'charm1',
  'Charm 2': 'charm2',
  'Charm 3': 'charm3',
};

// ------------------------------------------------------------------ gems

class GemIndex {
  private byName = new Map<string, Gem>();

  constructor(private cat: Catalog) {
    // where two gems share a name, the one a player can choose wins over a triggered or default one
    for (const g of cat.gemList) {
      const k = key(g.n);
      const had = this.byName.get(k);
      if (!had || (had.h && !g.h)) this.byName.set(k, g);
    }
  }

  find(el: Element): Gem | undefined {
    const id = (el.getAttribute('gemId') ?? '').split('/').pop() ?? '';
    return this.cat.gems.get(id) ?? this.byName.get(key(el.getAttribute('nameSpec') ?? ''));
  }
}

function readSkills(skills: Element | null, gems: GemIndex, missed: string[]): SkillGroup[] {
  if (!skills) return [];
  const sets = kids(skills, 'SkillSet');
  // early saves kept the groups straight under <Skills>
  const set = sets.length ? chosen(sets, skills.getAttribute('activeSkillSet'), 'id') : skills;
  const out: SkillGroup[] = [];
  for (const sk of kids(set, 'Skill')) {
    // a group an item or the tree grants is not a gem the character socketed
    if (sk.getAttribute('enabled') === 'false' || sk.getAttribute('source')) continue;
    let group: SkillGroup | null = null;
    let waiting: string[] = [];
    for (const g of kids(sk, 'Gem')) {
      if (g.getAttribute('enabled') === 'false') continue;
      const gem = gems.find(g);
      if (!gem) {
        const name = g.getAttribute('nameSpec');
        if (name) missed.push(name);
        continue;
      }
      if (gem.t === 's') {
        if (group) group.supports.length < MAX_SUPPORTS && group.supports.push(gem.id);
        else waiting.push(gem.id);
        continue;
      }
      const lv = Math.round(Number(g.getAttribute('level')));
      const q = Math.round(Number(g.getAttribute('quality')));
      group = { gem: gem.id, supports: waiting.slice(0, MAX_SUPPORTS) };
      if (lv >= 1 && lv <= MAX_GEM_LEVEL) group.lv = lv;
      if (q >= 1 && q <= MAX_QUALITY) group.q = q;
      waiting = [];
      out.push(group);
    }
  }
  return out.slice(0, MAX_SKILLS);
}

// ------------------------------------------------------------------ tree

/** One <Spec> as a tree for this class: its nodes and the attribute each attribute node was set to. */
function readSpec(model: TreeModel, like: Build, spec: Element): Build {
  const b = new Build(model);
  b.classIndex = like.classIndex;
  b.ascId = like.ascId;
  const attr = kid(kid(spec, 'Overrides'), 'AttributeOverride');
  const choice = new Map<number, Attr>();
  for (const [a, list] of [['str', 'strNodes'], ['dex', 'dexNodes'], ['int', 'intNodes']] as const) for (const id of ids(attr?.getAttribute(list))) choice.set(id, a);
  for (const id of ids(spec.getAttribute('nodes'))) {
    const n = model.nodes.get(id);
    if (!n || !b.isAvailable(n)) continue;
    b.allocated.add(id);
    if (n.isAttribute) b.attrChoice.set(id, choice.get(id) ?? b.defaultAttr());
  }
  b.allocated.add(b.cls!.startNode);
  if (b.asc) b.allocated.add(b.asc.startNode);
  return b;
}

/**
 * A Path of Building 2 export as a Pathweaver build. `cat` may be null (the gem and item lists
 * did not load): the tree, level and notes still come across, the skills and gear do not.
 */
export function fromPob(model: TreeModel, cat: Catalog | null, text: string): PobImport | PobFailure {
  const doc = decodeXml(text);
  const root = doc?.documentElement;
  if (!root) return 'not-pob';
  if (root.tagName === 'PathOfBuilding') return 'poe1';
  if (root.tagName !== 'PathOfBuilding2') return 'not-pob';

  const head = kid(root, 'Build');
  const cls = model.classes.find((c) => key(c.name) === key(head?.getAttribute('className') ?? ''));
  if (!cls) return 'class';
  const shell = new Build(model);
  shell.classIndex = cls.index;
  shell.ascId = cls.ascendancies.find((a) => key(a.name) === key(head?.getAttribute('ascendClassName') ?? ''))?.id ?? null;

  const tree = kid(root, 'Tree');
  const specs = kids(tree, 'Spec');
  const live = chosen(specs, tree?.getAttribute('activeSpec'), 'index');
  const build = live ? readSpec(model, shell, live) : shell;
  if (!live) build.allocated.add(cls.startNode);

  const l = (build.loadout = emptyLoadout());
  const level = Math.round(Number(head?.getAttribute('level')));
  if (level >= 1) l.level = Math.min(MAX_LEVEL, level);
  // PoB colours its notes with ^1 and ^xRRGGBB codes
  l.notes = (kid(root, 'Notes')?.textContent ?? '').replace(/\^x[0-9a-fA-F]{6}|\^\d/g, '').trim().slice(0, 4000);

  const missed: string[] = [];
  const asBase: string[] = [];
  if (cat) {
    l.skills = readSkills(kid(root, 'Skills'), new GemIndex(cat), missed);

    const itemsEl = kid(root, 'Items');
    const index = new ItemIndex(cat);
    const items = new Map<string, ItemText>();
    for (const el of kids(itemsEl, 'Item')) {
      const it = parsePobItem(textOf(el), Number(el.getAttribute('variant')) || null);
      if (it) items.set(el.getAttribute('id') ?? '', it);
    }
    const set = chosen(kids(itemsEl, 'ItemSet'), itemsEl?.getAttribute('activeItemSet'), 'id');
    for (const s of kids(set, 'Slot')) {
      const slot = SLOT_OF[s.getAttribute('name') ?? ''];
      const it = items.get(s.getAttribute('itemId') ?? '');
      if (!slot || !it) continue;
      const got = index.find(it);
      if (!got) {
        missed.push(it.name);
        continue;
      }
      if (got.asBase) asBase.push(it.name);
      // the two flasks are told apart by what they hold, whichever slot PoB had them in
      const at: SlotId = got.cls === 'LifeFlask' ? 'flask1' : got.cls === 'ManaFlask' ? 'flask2' : slot;
      if (!l.gear[at]) l.gear[at] = got.gear;
    }
    for (const s of kids(kid(live, 'Sockets'), 'Socket')) {
      const node = model.nodes.get(Number(s.getAttribute('nodeId')));
      const it = items.get(s.getAttribute('itemId') ?? '');
      if (!node || node.kind !== 'jewel' || !build.allocated.has(node.id) || !it) continue;
      const got = index.find(it);
      if (!got) missed.push(it.name);
      else if (got.asBase) asBase.push(it.name);
      if (got?.family === 'jewel') l.jewels[node.id] = got.gear;
    }
  }

  // other trees in the file (a leveling plan) become stages, in the order PoB lists them
  if (specs.length > 1 && live) {
    const at = specs.indexOf(live);
    const from = Math.max(0, Math.min(at - MAX_STAGES + 1, specs.length - MAX_STAGES));
    const shown = specs.slice(Math.max(from, 0), Math.max(from, 0) + MAX_STAGES);
    l.stages = shown.map((spec, i) => {
      const name = (spec.getAttribute('title') || `Stage ${i + 1}`).slice(0, 30);
      if (spec === live) return { name, level: l.level, notes: '', code: '' };
      const b = readSpec(model, shell, spec);
      // PoB gives a tree no level of its own. Estimate one from its points, as if the quests'
      // points arrived evenly on the way to 100: it always leaves the tree affordable.
      const about = Math.min(MAX_LEVEL, Math.round(1 + (b.pointsUsed().main * (MAX_LEVEL - 1)) / (MAX_LEVEL - 1 + QUEST_POINTS)));
      return { name, level: about, notes: '', code: b.nodesCode() };
    });
    l.stage = shown.indexOf(live);
  }

  const used = build.pointsUsed();
  return {
    code: build.encode(),
    points: used.main + used.asc,
    skills: l.skills.length,
    items: Object.keys(l.gear).length + Object.keys(l.jewels).length,
    stages: l.stages.length,
    missed: [...new Set(missed)],
    asBase: [...new Set(asBase)],
  };
}
