import { cleanStat } from '../data/model';
import type { Build } from './build';

export interface StatLine {
  template: string;
  values: number[];
  text: string;
  count: number;
  category: string;
  /** The nodes this line was added up from. */
  sources: number[];
}

const NUM = /[-+]?\d+(?:\.\d+)?/g;

const CATEGORIES: [string, RegExp][] = [
  ['Attributes', /\b(strength|dexterity|intelligence|attribute)/i],
  ['Life & Mana', /\b(life|mana|regenerat|leech|recoup|flask)/i],
  ['Defence', /\b(armour|evasion|energy shield|block|resist|deflect|guard|ailment threshold|stun threshold|damage taken)/i],
  ['Critical', /\bcritical/i],
  ['Elemental', /\b(fire|cold|lightning|elemental|ignite|freeze|shock|chill)/i],
  ['Chaos & Physical', /\b(chaos|physical|bleed|poison)/i],
  ['Speed', /\b(speed|cooldown|cast)/i],
  ['Minions', /\bminion/i],
  ['Damage', /\bdamage/i],
];

function categorize(text: string): string {
  for (const [name, re] of CATEGORIES) if (re.test(text)) return name;
  return 'Other';
}

function format(template: string, values: number[]): string {
  let i = 0;
  return template.replace(/#/g, () => {
    const v = values[i++] ?? 0;
    const r = Math.round(v * 100) / 100;
    return String(r);
  });
}

/** Sum identical stat templates across a set of nodes: by default, every allocated one. */
export function aggregateStats(build: Build, ids: Iterable<number> = build.allocated): StatLine[] {
  const lines = new Map<string, StatLine>();
  for (const id of ids) {
    const n = build.model.nodes.get(id)!;
    if (n.kind === 'classStart' || n.kind === 'ascStart') continue;
    for (const raw of build.view(n).stats) {
      for (const part of cleanStat(raw).split('\n')) {
        const values = (part.match(NUM) ?? []).map(Number);
        const template = part.replace(NUM, (m) => (m.startsWith('+') ? '+#' : m.startsWith('-') ? '-#' : '#'));
        const key = template.toLowerCase();
        const line = lines.get(key);
        if (line) {
          line.count++;
          if (line.sources[line.sources.length - 1] !== id) line.sources.push(id);
          values.forEach((v, i) => (line.values[i] = (line.values[i] ?? 0) + Math.abs(v)));
        } else {
          lines.set(key, { template, values: values.map(Math.abs), text: '', count: 1, category: categorize(part), sources: [id] });
        }
      }
    }
  }
  const out = [...lines.values()];
  for (const l of out) l.text = l.values.length ? format(l.template.replace(/[+-]#/g, (m) => m[0] + '#'), l.values) : l.template;
  return out.sort((a, b) => a.category.localeCompare(b.category) || b.count - a.count || a.text.localeCompare(b.text));
}

export function attributeTotals(build: Build) {
  const c = build.cls;
  const t = { str: c?.attrs.str ?? 0, dex: c?.attrs.dex ?? 0, int: c?.attrs.int ?? 0 };
  for (const id of build.allocated) {
    const a = build.view(build.model.nodes.get(id)!).attr;
    t.str += a.str;
    t.dex += a.dex;
    t.int += a.int;
  }
  return t;
}
