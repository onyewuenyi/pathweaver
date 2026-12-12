// Skill gems and items a loadout can hold, from public/loadout/ (built by scripts/sync-loadout.mjs).
// Loaded the first time the loadout is opened or a link that holds one is read.

export type GemType = 'a' | 's' | 'p';

export interface Gem {
  id: string;
  n: string;
  /** active, support or spirit (persistent buffs that reserve spirit) */
  t: GemType;
  /** r / g / b by main attribute, w for gems with none */
  c: 'r' | 'g' | 'b' | 'w';
  tags: string[];
  i: string;
  d: string;
  s: string[];
  /** recommended supports */
  r: string[];
  l?: 1;
  /** in the data so old links still read, but not offered in lists */
  h?: 1;
}

export type Family = 'weapon' | 'weapon1' | 'weapon2' | 'offhand' | 'helmet' | 'body' | 'gloves' | 'boots' | 'amulet' | 'ring' | 'belt' | 'flask' | 'charm' | 'jewel';

export interface BaseItem {
  id: string;
  n: string;
  c: string;
  f: Family;
  i: string;
  lv?: number;
  rq?: [number, number, number];
  p?: { ar?: number | string; ev?: number | string; es?: number | string; bl?: number; pd?: string; as?: number; cr?: number; lf?: number; mn?: number };
}

export interface UniqueItem {
  id: string;
  n: string;
  c: string;
  f: Family;
  i: string;
  /** base type, level and attribute requirements, implicit and explicit modifiers (from poe2db) */
  b?: string;
  lv?: number;
  rq?: [number, number, number];
  im?: string[];
  m?: string[];
}

const BASE = 'loadout/';
/** Icons come from the RePoE export's site, which serves the game art as webp. */
const ART = 'https://repoe-fork.github.io/poe2/';
export const artUrl = (path: string) => (path ? `${ART}${path}.webp` : '');

export class Catalog {
  readonly gems = new Map<string, Gem>();
  readonly bases = new Map<string, BaseItem>();
  readonly uniques = new Map<string, UniqueItem>();
  readonly gemList: Gem[];
  readonly baseList: BaseItem[];
  readonly uniqueList: UniqueItem[];

  private constructor(gems: Gem[], items: { bases: BaseItem[]; uniques: UniqueItem[] }) {
    this.gemList = gems;
    this.baseList = items.bases;
    this.uniqueList = items.uniques;
    for (const g of gems) this.gems.set(g.id, g);
    for (const b of items.bases) this.bases.set(b.id, b);
    for (const u of items.uniques) this.uniques.set(u.id, u);
  }

  private static pending: Promise<Catalog | null> | null = null;
  private static ready: Catalog | null = null;

  /** The catalog if it has already loaded. */
  static peek(): Catalog | null {
    return Catalog.ready;
  }

  /** Shared and never rejects: without the catalog the loadout still shows the ids it holds. */
  static load(): Promise<Catalog | null> {
    return (Catalog.pending ??= Promise.all([
      fetch(`${BASE}gems.json`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))),
      fetch(`${BASE}items.json`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))),
    ])
      .then(([g, i]) => (Catalog.ready = new Catalog(g, i)))
      .catch((e) => {
        console.warn('Gem and item catalog unavailable', e);
        Catalog.pending = null;
        return null;
      }));
  }

  item(kind: 'unique' | 'base', id: string): BaseItem | UniqueItem | undefined {
    return kind === 'unique' ? this.uniques.get(id) : this.bases.get(id);
  }
}

/** Display colour for a gem, by its attribute. */
export const GEM_COLOUR: Record<Gem['c'], string> = { r: '#e0705a', g: '#7fc46a', b: '#6f9bea', w: '#c9c3b3' };

/** An item's name; a unique's id is its name, but a base the data no longer has keeps only a code. */
export function itemName(it: { kind: 'unique' | 'base'; id: string }, item?: { n: string }): string {
  return item?.n ?? (it.kind === 'unique' ? it.id : 'Unknown item');
}

/** A gem's name; for an id the data no longer has (an old link, a renamed gem), the id made readable. */
export function gemName(id: string, g?: Gem): string {
  return g?.n ?? (id.replace(/^.*\//, '').replace(/^(SkillGem|SupportGem|Support)/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim() || id);
}
