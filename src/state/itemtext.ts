import type { BaseItem, Catalog, Gem, UniqueItem } from '../data/catalog';
import type { GearItem } from './loadout';

/**
 * Items as text. Two writers are read here:
 *
 * - the game: Ctrl+C over an item copies it as blocks divided by lines of dashes: its class,
 *   rarity and name, then properties, requirements, the item level, and its modifiers;
 * - Path of Building: rarity, name and base type, "Key: value" details, an "Implicits: n" line,
 *   then the modifiers, each with optional {tags} in front.
 *
 * Either way the result is the same: what the item is called, and the modifiers it rolled.
 */
export interface ItemText {
  /** NORMAL, MAGIC, RARE, UNIQUE… */
  rarity: string;
  name: string;
  /** the base type, when the text states it apart from the name (rares and uniques) */
  base: string;
  /** every modifier line, implicits first, as rolled */
  mods: string[];
  /** only the lines that carry a rolled value */
  rolled: string[];
}

const key = (s: string) => s.trim().toLowerCase();
const isUnique = (it: ItemText) => it.rarity === 'UNIQUE' || it.rarity === 'RELIC';

/** True for text that opens the way either writer opens an item. */
export function looksLikeItem(text: string): boolean {
  return /^\s*(Item Class:[^\n]*\n\s*)?Rarity:\s*\w+/i.test(text);
}

// ------------------------------------------------------------------ Path of Building

/** "(10-20)" at 0.5 is 15: the value the item actually rolled, to the precision the range is written in. */
function roll(a: string, b: string, at: number): string {
  const lo = Number(a);
  const hi = Number(b);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return `(${a}-${b})`;
  const places = Math.max(a.split('.')[1]?.length ?? 0, b.split('.')[1]?.length ?? 0);
  const v = lo + (hi - lo) * Math.max(0, Math.min(1, at));
  return places ? v.toFixed(places) : String(Math.floor(v + 0.5));
}

/** A modifier line without PoB's {tags}; null if it belongs to a variant that is not the one chosen. */
function pobMod(line: string, variant: number | null): { text: string; rolled: boolean } | null {
  let rest = line;
  let range: number | null = null;
  for (let m = /^\{([^}]*)\}/.exec(rest); m; m = /^\{([^}]*)\}/.exec(rest)) {
    rest = rest.slice(m[0].length);
    const [k, v = ''] = m[1].split(':');
    if (k === 'range') range = Number(v);
    else if (k === 'variant' && variant != null && !v.split(',').map(Number).includes(variant)) return null;
  }
  rest = rest.trim();
  if (!rest) return null;
  let rolled = false;
  if (range != null && Number.isFinite(range)) {
    const at = range;
    rest = rest.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, a: string, b: string) => ((rolled = true), roll(a, b, at)));
  }
  return { text: rest.slice(0, 200), rolled };
}

/** An item as Path of Building keeps it. `variant` is the one its element says is selected. */
export function parsePobItem(raw: string, variant: number | null = null): ItemText | null {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rarity = /^Rarity:\s*(\w+)/i.exec(lines[0] ?? '')?.[1]?.toUpperCase();
  if (!rarity || lines.length < 2) return null;
  const detail = (l: string) => /^[A-Z][A-Za-z ]*:\s?/.test(l);
  let i = 1;
  const name = lines[i++];
  const named = rarity === 'RARE' || rarity === 'UNIQUE' || rarity === 'RELIC';
  const base = named && lines[i] && !detail(lines[i]) ? lines[i++] : '';
  let implicits = -1;
  for (; i < lines.length; i++) {
    const sel = /^Selected Variant:\s*(\d+)/.exec(lines[i]);
    if (sel) variant = Number(sel[1]);
    if (/^Implicits:\s*\d+/.test(lines[i])) {
      implicits = i++;
      break;
    }
  }
  // without the "Implicits:" line (hand-written items), whatever is not a detail is a modifier
  const body = implicits >= 0 ? lines.slice(i) : lines.slice(named && base ? 3 : 2).filter((l) => !detail(l));
  const mods: string[] = [];
  const rolled: string[] = [];
  for (const l of body) {
    const m = pobMod(l, variant);
    if (!m) continue;
    mods.push(m.text);
    if (m.rolled) rolled.push(m.text);
  }
  return { rarity, name, base, mods, rolled };
}

// ------------------------------------------------------------------ the game

/** What follows an item's modifiers in the game's text and is not one. */
const NOT_A_MOD = /^(Corrupted|Twice Corrupted|Mirrored|Unidentified|Split|Unmodifiable|Sanctified|Note:|Right click|Shift click|Place into|Used automatically|Can only hold|Refills as|Travel to|\{)/i;
const MARK = /\s*\((implicit|enchant|rune|crafted|fractured|desecrated|augmented|mutated)\)\s*$/i;

/** An item as the game copies it (Ctrl+C over it, with or without Alt for the detailed form). */
export function parseGameItem(text: string): ItemText | null {
  const blocks = text
    .split(/\r?\n\s*-{4,}\s*(?:\r?\n|$)/)
    .map((b) => b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length);
  const head = blocks[0] ?? [];
  let i = /^Item Class:/i.test(head[0] ?? '') ? 1 : 0;
  const rarity = /^Rarity:\s*(\w+)/i.exec(head[i++] ?? '')?.[1]?.toUpperCase();
  const name = head[i++];
  if (!rarity || !name) return null;
  const base = head[i] ?? '';
  // modifiers are the blocks after the one that states the item level
  const at = blocks.findIndex((b) => b.some((l) => /^Item Level:/i.test(l)));
  if (at < 0) return null;
  const mods: string[] = [];
  for (const b of blocks.slice(at + 1)) {
    for (const raw of b) {
      if (NOT_A_MOD.test(raw)) continue;
      // the detailed form writes each value's range after it: "+135(120-150) to maximum Life"
      const line = raw.replace(MARK, '').replace(/(\d)\((-?[\d.]+)-(-?[\d.]+)\)/g, '$1').trim();
      if (line) mods.push(line.slice(0, 200));
    }
  }
  // a unique ends with its flavour text, which has no numbers; its rolls are the lines that do
  const rolled = mods.filter((m) => /\d/.test(m));
  return { rarity, name, base, mods: rarity === 'UNIQUE' ? rolled : mods, rolled };
}

export interface GemText {
  name: string;
  level?: number;
  quality?: number;
}

/** A gem as the game copies it: "Rarity: Gem", its name, then its tags, level and quality. */
export function parseGameGem(text: string): GemText | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => /^Rarity:\s*Gem\b/i.test(l));
  const name = at >= 0 ? lines[at + 1] : '';
  if (!name || /^-{4,}/.test(name)) return null;
  // the first "Level:" is the gem's own; a later one, under Requirements, is the character's
  const req = lines.findIndex((l) => /^Requirements:?$/i.test(l));
  const own = lines.slice(at + 2, req > at ? req : undefined);
  const level = Number(/^Level:\s*(\d+)/i.exec(own.find((l) => /^Level:/i.test(l)) ?? '')?.[1]);
  const quality = Number(/^Quality:\s*\+?(\d+)/i.exec(lines.find((l) => /^Quality:/i.test(l)) ?? '')?.[1]);
  return { name, level: level || undefined, quality: quality || undefined };
}

/** The gem of that name; where two share one, the gem a player can choose rather than a triggered one. */
export function gemByName(cat: Catalog, name: string): Gem | undefined {
  const k = key(name);
  let hit: Gem | undefined;
  for (const g of cat.gemList) if (key(g.n) === k && (!hit || (hit.h && !g.h))) hit = g;
  return hit;
}

/** An item from either writer; null when the text is not one. */
export function parseItemText(text: string): ItemText | null {
  if (!looksLikeItem(text)) return null;
  return /\n\s*-{4,}/.test(text) ? parseGameItem(text) : parsePobItem(text);
}

// ------------------------------------------------------------------ matching

export interface FoundItem {
  gear: GearItem;
  family: string;
  /** the item class: "LifeFlask", "Ring"… */
  cls: string;
  /** what it reads as in the planner */
  label: string;
  /** a unique this data does not have, carried over as its base type with its modifiers */
  asBase: boolean;
}

/** Finds this planner's entry for an item read from text, by the unique's name or the base type's. */
export class ItemIndex {
  private uniques = new Map<string, UniqueItem>();
  private bases = new Map<string, BaseItem>();
  /** longest first, so "Giant Life Flask" is found before "Life Flask" inside a magic item's name */
  private byLength: BaseItem[];

  constructor(cat: Catalog) {
    for (const u of cat.uniqueList) this.uniques.set(key(u.n), u);
    for (const b of cat.baseList) this.bases.set(key(b.n), b);
    this.byLength = [...cat.baseList].sort((a, b) => b.n.length - a.n.length);
  }

  private baseOf(it: ItemText): BaseItem | undefined {
    const stated = it.base ? this.bases.get(key(it.base)) : undefined;
    if (stated) return stated;
    // a normal item is named for its base; a magic one wraps the base in a prefix and a suffix
    const exact = this.bases.get(key(it.name));
    if (exact) return exact;
    const name = ` ${key(it.name)} `;
    return this.byLength.find((b) => name.includes(` ${key(b.n)} `));
  }

  /** Null when neither the item nor its base type is in the data. */
  find(it: ItemText): FoundItem | null {
    if (isUnique(it)) {
      const u = this.uniques.get(key(it.name));
      if (u) return { gear: { kind: 'unique', id: u.id, mods: it.rolled.slice(0, 12) }, family: u.f, cls: u.c, label: u.n, asBase: false };
    }
    const b = this.baseOf(it);
    if (!b) return null;
    return { gear: { kind: 'base', id: b.id, mods: it.mods.slice(0, 12) }, family: b.f, cls: b.c, label: b.n, asBase: isUnique(it) };
  }
}
