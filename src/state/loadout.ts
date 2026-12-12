import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';

/** Everything about a character that is not the passive tree: who it is, its skills and its gear. */
export interface Loadout {
  name: string;
  /** Character level, 1–100. Sets how many passive points the build has to spend. */
  level: number;
  notes: string;
  skills: SkillGroup[];
  gear: Partial<Record<SlotId, GearItem>>;
  /** Jewels by the id of the tree socket they sit in. */
  jewels: Record<number, GearItem>;
  /**
   * Trees for points along the way (a leveling plan). Empty for a build with one tree. The
   * active stage's nodes are the live tree; every other stage keeps its nodes as a tree code.
   */
  stages: Stage[];
  stage: number;
}

export interface Stage {
  name: string;
  level: number;
  /** what to do at this point of the plan: skills to swap, gear to look for */
  notes: string;
  /** allocated nodes, in the share link's `n` encoding; '' for the active stage */
  code: string;
}

export const MAX_STAGES = 8;

/** One skill gem and the support gems socketed into it. */
export interface SkillGroup {
  gem: string;
  supports: string[];
  /** gem level and quality, when the planner states them */
  lv?: number;
  q?: number;
}

export const MAX_GEM_LEVEL = 40;
export const MAX_QUALITY = 20;

/** "Lv 20 · 20%", or '' when neither is stated. */
export const gemGrade = (s: SkillGroup) => [s.lv ? `Lv ${s.lv}` : '', s.q ? `${s.q}% quality` : ''].filter(Boolean).join(' · ');

/** A unique by name, or a base type with the modifiers written in by hand. */
export interface GearItem {
  kind: 'unique' | 'base';
  id: string;
  mods: string[];
}

export const SLOTS = [
  { id: 'weapon', label: 'Weapon', families: ['weapon1', 'weapon2', 'weapon'] },
  { id: 'offhand', label: 'Off hand', families: ['offhand', 'weapon1', 'weapon'] },
  { id: 'helmet', label: 'Helmet', families: ['helmet'] },
  { id: 'body', label: 'Body armour', families: ['body'] },
  { id: 'gloves', label: 'Gloves', families: ['gloves'] },
  { id: 'boots', label: 'Boots', families: ['boots'] },
  { id: 'amulet', label: 'Amulet', families: ['amulet'] },
  { id: 'ring1', label: 'Left ring', families: ['ring'] },
  { id: 'ring2', label: 'Right ring', families: ['ring'] },
  { id: 'belt', label: 'Belt', families: ['belt'] },
  { id: 'flask1', label: 'Life flask', families: ['flask'] },
  { id: 'flask2', label: 'Mana flask', families: ['flask'] },
  { id: 'charm1', label: 'Charm', families: ['charm'] },
  { id: 'charm2', label: 'Charm', families: ['charm'] },
  { id: 'charm3', label: 'Charm', families: ['charm'] },
  { id: 'weaponB', label: 'Weapon (set II)', families: ['weapon1', 'weapon2', 'weapon'] },
  { id: 'offhandB', label: 'Off hand (set II)', families: ['offhand', 'weapon1', 'weapon'] },
] as const;

export type SlotId = (typeof SLOTS)[number]['id'];

export const MAX_SKILLS = 12;
export const MAX_SUPPORTS = 5;
export const MAX_LEVEL = 100;
/** Points the campaign's quests give, on top of one per level after the first. */
export const QUEST_POINTS = 24;

export const emptyLoadout = (): Loadout => ({ name: '', level: MAX_LEVEL, notes: '', skills: [], gear: {}, jewels: {}, stages: [], stage: 0 });

export function cloneLoadout(l: Loadout): Loadout {
  return {
    name: l.name,
    level: l.level,
    notes: l.notes,
    skills: l.skills.map((s) => ({ ...s, supports: [...s.supports] })),
    gear: Object.fromEntries(Object.entries(l.gear).map(([k, v]) => [k, { kind: v!.kind, id: v!.id, mods: [...v!.mods] }])),
    jewels: Object.fromEntries(Object.entries(l.jewels).map(([k, v]) => [k, { kind: v.kind, id: v.id, mods: [...v.mods] }])),
    stages: l.stages.map((st) => ({ ...st })),
    stage: l.stage,
  };
}

export function isEmptyLoadout(l: Loadout): boolean {
  return !l.name && l.level === MAX_LEVEL && !l.notes && !l.skills.length && !Object.keys(l.gear).length && !Object.keys(l.jewels).length && !l.stages.length;
}

const clampLevel = (n: unknown) => Math.max(1, Math.min(MAX_LEVEL, Math.round(Number(n)) || MAX_LEVEL));
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * Pack a loadout for a link: short keys, deflated, base64url. A loadout with nothing in it packs
 * to '' so tree-only links stay as short as before.
 */
export function packLoadout(l: Loadout): string {
  if (isEmptyLoadout(l)) return '';
  const o: Record<string, unknown> = {};
  if (l.name) o.n = l.name;
  if (l.level !== MAX_LEVEL) o.l = l.level;
  if (l.notes) o.t = l.notes;
  if (l.skills.length) o.s = l.skills.map((s) => [s.gem, ...s.supports]);
  if (l.skills.some((s) => s.lv || s.q)) o.sq = l.skills.map((s) => (s.lv || s.q ? [s.lv ?? 0, s.q ?? 0] : 0));
  const gear = Object.entries(l.gear);
  const jewels = Object.entries(l.jewels);
  if (jewels.length) o.j = Object.fromEntries(jewels.map(([k, v]) => [k, [(v.kind === 'unique' ? 'u:' : 'b:') + v.id, ...v.mods]]));
  if (l.stages.length) {
    o.st = l.stages.map((st) => (st.notes ? [st.name, st.level, st.code, st.notes] : [st.name, st.level, st.code]));
    o.sa = l.stage;
  }
  if (gear.length) o.g = Object.fromEntries(gear.map(([k, v]) => [k, [(v!.kind === 'unique' ? 'u:' : 'b:') + v!.id, ...v!.mods]]));
  const bytes = deflateSync(strToU8(JSON.stringify(o)), { level: 9 });
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The reverse of packLoadout; anything unreadable comes back as an empty loadout. */
export function unpackLoadout(code: string | null): Loadout {
  const l = emptyLoadout();
  if (!code) return l;
  try {
    const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    const o = JSON.parse(strFromU8(inflateSync(Uint8Array.from(bin, (c) => c.charCodeAt(0)))));
    l.name = str(o.n, 60);
    if (o.l !== undefined) l.level = clampLevel(o.l);
    l.notes = str(o.t, 4000);
    if (Array.isArray(o.s)) {
      for (const g of o.s.slice(0, MAX_SKILLS)) {
        if (!Array.isArray(g) || typeof g[0] !== 'string') continue;
        l.skills.push({ gem: g[0], supports: g.slice(1, 1 + MAX_SUPPORTS).filter((x: unknown) => typeof x === 'string') });
      }
      if (Array.isArray(o.sq)) {
        o.sq.slice(0, l.skills.length).forEach((v: unknown, i: number) => {
          if (!Array.isArray(v)) return;
          const lv = Math.round(Number(v[0]) || 0);
          const q = Math.round(Number(v[1]) || 0);
          if (lv >= 1) l.skills[i].lv = Math.min(MAX_GEM_LEVEL, lv);
          if (q >= 1) l.skills[i].q = Math.min(MAX_QUALITY, q);
        });
      }
    }
    if (o.g && typeof o.g === 'object') {
      for (const slot of SLOTS) {
        const v = o.g[slot.id];
        if (!Array.isArray(v) || typeof v[0] !== 'string') continue;
        const [tag, ...rest] = v as string[];
        const kind = tag.startsWith('u:') ? 'unique' : 'base';
        l.gear[slot.id] = { kind, id: tag.slice(2), mods: rest.filter((m) => typeof m === 'string').map((m) => m.slice(0, 200)).slice(0, 12) };
      }
    }
    if (o.j && typeof o.j === 'object') {
      for (const [k, v] of Object.entries(o.j).slice(0, 40)) {
        if (!/^\d+$/.test(k) || !Array.isArray(v) || typeof v[0] !== 'string') continue;
        const [tag, ...rest] = v as string[];
        l.jewels[Number(k)] = { kind: tag.startsWith('u:') ? 'unique' : 'base', id: tag.slice(2), mods: rest.filter((m) => typeof m === 'string').map((m) => m.slice(0, 200)).slice(0, 12) };
      }
    }
    if (Array.isArray(o.st)) {
      for (const st of o.st.slice(0, MAX_STAGES)) {
        if (!Array.isArray(st)) continue;
        l.stages.push({ name: str(st[0], 30) || `Stage ${l.stages.length + 1}`, level: clampLevel(st[1]), code: typeof st[2] === 'string' ? st[2] : '', notes: str(st[3], 1500) });
      }
      l.stage = Math.max(0, Math.min(l.stages.length - 1, Number(o.sa) || 0));
      if (l.stages.length) l.stages[l.stage].code = '';
    }
  } catch {
    return emptyLoadout();
  }
  return l;
}
