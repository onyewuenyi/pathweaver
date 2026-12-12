import { cleanStat } from '../data/model';
import type { Catalog } from '../data/catalog';
import type { Build } from './build';
import { SLOTS, type SlotId } from './loadout';
import { attributeTotals } from './stats';

export type Attrs = { str: number; dex: number; int: number };

const WHICH: Record<string, (keyof Attrs)[]> = {
  strength: ['str'],
  dexterity: ['dex'],
  intelligence: ['int'],
  'all attributes': ['str', 'dex', 'int'],
  'strength and dexterity': ['str', 'dex'],
  'strength and intelligence': ['str', 'int'],
  'dexterity and intelligence': ['dex', 'int'],
};
/** "+(30—40) to Dexterity", "+12 to all Attributes": the low end of a range, so a check never flatters. */
const ATTR_LINE = /^\+\(?(\d+)(?:—\d+)?\)? to (all attributes|strength and dexterity|strength and intelligence|dexterity and intelligence|strength|dexterity|intelligence)$/i;

/** Every modifier line an equipped item carries: a unique's own, plus whatever was typed in. */
export function itemLines(build: Build, cat: Catalog | null, slot: SlotId): string[] {
  const it = build.loadout.gear[slot];
  if (!it) return [];
  const u = it.kind === 'unique' ? cat?.uniques.get(it.id) : undefined;
  return [...(u?.im ?? []), ...(u?.m ?? []), ...it.mods];
}

/** Attributes granted by gear, read from modifier text. */
export function gearAttributes(build: Build, cat: Catalog | null): Attrs {
  const t = { str: 0, dex: 0, int: 0 };
  for (const slot of SLOTS) {
    for (const raw of itemLines(build, cat, slot.id)) {
      const m = cleanStat(raw).trim().match(ATTR_LINE);
      if (!m) continue;
      for (const k of WHICH[m[2].toLowerCase()]) t[k] += Number(m[1]);
    }
  }
  return t;
}

export interface Shortfall {
  slot: SlotId;
  /** e.g. "71 Dex (you have 55)", "level 50" */
  needs: string[];
}

/**
 * What the character has (class, tree, gear) against what each item asks for. An item's own
 * attributes count toward its own requirement, as they do in game only for other items; that
 * difference is small enough to leave for now.
 */
export function requirementCheck(build: Build, cat: Catalog | null) {
  const tree = attributeTotals(build);
  const gear = gearAttributes(build, cat);
  const have: Attrs = { str: tree.str + gear.str, dex: tree.dex + gear.dex, int: tree.int + gear.int };
  const short: Shortfall[] = [];
  if (cat) {
    for (const slot of SLOTS) {
      const it = build.loadout.gear[slot.id];
      if (!it) continue;
      const item = cat.item(it.kind, it.id);
      if (!item) continue;
      const needs: string[] = [];
      const lv = 'lv' in item ? item.lv : undefined;
      if (lv && lv > build.loadout.level) needs.push(`level ${lv}`);
      const rq = 'rq' in item ? item.rq : undefined;
      if (rq) {
        (['str', 'dex', 'int'] as const).forEach((k, i) => {
          if (rq[i] > have[k]) needs.push(`${rq[i]} ${k[0].toUpperCase()}${k.slice(1)} (you have ${have[k]})`);
        });
      }
      if (needs.length) short.push({ slot: slot.id, needs });
    }
  }
  return { tree, gear, have, short };
}
