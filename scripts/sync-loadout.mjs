// Builds public/loadout/: the skill gems and items a loadout can hold, trimmed from the RePoE
// export of the game files (https://repoe-fork.github.io/poe2/).
//
//   node scripts/sync-loadout.mjs            use the cached export where present
//   node scripts/sync-loadout.mjs --refresh  download it again (after a game patch)
//
// Unique items' base types, requirements and modifiers are not in the export; they come from
// poe2db.tw's unique item list (one page, game text), credited like the glossary.
//
// The export is cached in vendor/repoe so re-runs work offline. The output is committed, so
// `npm run dev` and `npm run build` never depend on the export being reachable. Icons are not
// copied: the app loads them from the export's site when a list is opened.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'vendor', 'repoe');
const outDir = join(root, 'public', 'loadout');
const SITE = 'https://repoe-fork.github.io/poe2/';
const refresh = process.argv.includes('--refresh');

for (const d of [cacheDir, outDir]) mkdirSync(d, { recursive: true });

async function load(name) {
  const file = join(cacheDir, name);
  if (refresh || !existsSync(file)) {
    process.stdout.write(`downloading ${name}… `);
    const res = await fetch(SITE + name);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    console.log('done');
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
async function uniquePage() {
  const file = join(cacheDir, 'poe2db-unique-items.html');
  if (refresh || !existsSync(file)) {
    process.stdout.write('downloading poe2db unique list… ');
    const res = await fetch('https://poe2db.tw/us/Unique_item', { headers: { 'user-agent': UA, accept: 'text/html' } });
    if (!res.ok) throw new Error(`poe2db: HTTP ${res.status}`);
    writeFileSync(file, await res.text());
    console.log('done');
  }
  return readFileSync(file, 'utf8');
}

const decode = (t) =>
  t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ');

/** A modifier line in the glossary's markup: keywords in [brackets], ranges as "(a—b)". */
function modLine(html) {
  if (/^\s*<span class="secondary">/.test(html)) return ''; // art variants and similar notes
  return decode(
    html
      .replace(/<span class="ndash">[^<]*<\/span>/g, '—')
      .replace(/<span class="KeywordPopups"[^>]*>([^<]*)<\/span>/g, '[$1]')
      .replace(/<br\s*\/?>/g, ' ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** name -> what poe2db lists for it */
function parseUniques(html) {
  const out = new Map();
  for (const block of html.split('<div class="d-flex border-top rounded">').slice(1)) {
    const name = block.match(/<span class="uniqueName">([^<]*)<\/span>/)?.[1];
    if (!name) continue;
    const base = block.match(/<span class="uniqueTypeLine">([^<]*)<\/span>/)?.[1] ?? '';
    const req = block.match(/<div class="requirements">([\s\S]*?)<\/div>/)?.[1].replace(/<[^>]+>/g, '') ?? '';
    const num = (re) => Number(req.match(re)?.[1] ?? 0) || undefined;
    const lines = (cls) => [...block.matchAll(new RegExp(`<div class="${cls}">([\\s\\S]*?)<\\/div>`, 'g'))].map((m) => modLine(m[1])).filter(Boolean);
    const entry = {
      b: decode(base),
      lv: num(/Level (\d+)/),
      rq: req.match(/\d+ (Str|Dex|Int)/) ? [num(/(\d+) Str/) ?? 0, num(/(\d+) Dex/) ?? 0, num(/(\d+) Int/) ?? 0] : undefined,
      im: lines('implicitMod'),
      m: lines('explicitMod'),
    };
    if (!out.has(decode(name))) out.set(decode(name), entry);
  }
  return out;
}

const uniqueInfo = parseUniques(await uniquePage());

const [gems, skills, uniques, bases] = await Promise.all(
  ['skill_gems.min.json', 'skills.min.json', 'uniques.min.json', 'base_items.min.json'].map(load),
);

const junk = (name) => !name || /\[DNT|UNUSED|^\s*$|^coming soon$/i.test(name);
const short = (id) => id.split('/').pop();
const icon = (dds) => (dds ? dds.replace(/\.dds$/i, '') : '');

// ---------------------------------------------------------------- gems

/** Stat lines of a skill at a level: the highest level up to `want` that the export has. */
function statLines(skill, want) {
  const set = skill?.stat_sets?.[0];
  if (!set?.per_level) return [];
  const levels = Object.keys(set.per_level).map(Number).sort((a, b) => a - b);
  const at = levels.filter((l) => l <= want).pop() ?? levels[0];
  const text = set.per_level[at]?.stat_text ?? {};
  return [...new Set(Object.values(text).flatMap((t) => String(t).split('\n').join(' ')))].filter(Boolean);
}

const outGems = [];
const known = new Set();
for (const [id, g] of Object.entries(gems)) {
  // gems named for what they hold ("Spectre: {0}") go by their plain name
  const name = g.base_item?.display_name?.replace(/:\s*\{\d+\}$/, '');
  if (junk(name) || g.base_item?.release_state !== 'released') continue;
  const skill = skills[g.grants_skills?.[0]];
  const type = g.gem_type === 'support' ? 's' : g.gem_type === 'spirit' ? 'p' : 'a';
  const desc = type === 's' ? g.support_text ?? '' : skill?.active_skill?.description ?? '';
  const key = short(id);
  if (known.has(key)) continue;
  known.add(key);
  outGems.push({
    id: key,
    n: name,
    t: type,
    c: g.color,
    tags: (g.tags ?? []).filter((t) => !['grants_active_skill', 'support', 'strength', 'dexterity', 'intelligence'].includes(t)),
    i: icon(g.icon_dds_file),
    d: desc.replace(/\s+/g, ' ').trim(),
    s: statLines(skill, type === 's' ? 1 : 20).slice(0, 8),
    r: (g.recommended_supports ?? []).map(short),
    l: g.is_lineage ? 1 : undefined,
    // kept so old links still read, but not offered: weapons' own attacks, what supports and
    // items trigger, and retired skills are not gems a player chooses
    h: /^SkillGem(PlayerDefault|Triggered|Unusable)/.test(key) ? 1 : undefined,
    w: g.requirement_weights ? [g.requirement_weights.strength, g.requirement_weights.dexterity, g.requirement_weights.intelligence] : undefined,
  });
}
for (const g of outGems) g.r = g.r.filter((r) => known.has(r));
outGems.sort((a, b) => a.n.localeCompare(b.n));

// ---------------------------------------------------------------- items

/** Equipment slot families, by the game's item class. */
const FAMILY = {
  'One Hand Mace': 'weapon1', Sceptre: 'weapon1', Wand: 'weapon1', Spear: 'weapon1', Flail: 'weapon1', Dagger: 'weapon1', Claw: 'weapon1', 'One Hand Sword': 'weapon1', 'One Hand Axe': 'weapon1',
  'Two Hand Mace': 'weapon2', Warstaff: 'weapon2', Staff: 'weapon2', Bow: 'weapon2', Crossbow: 'weapon2', Talisman: 'weapon2', 'Two Hand Sword': 'weapon2', 'Two Hand Axe': 'weapon2',
  TowerShield: 'offhand', Buckler: 'offhand', Targe: 'offhand', CrestShield: 'offhand', Shield: 'offhand', Focus: 'offhand', Focii: 'offhand', Quiver: 'offhand',
  Helmet: 'helmet', 'Body Armour': 'body', Gloves: 'gloves', Boots: 'boots', Amulet: 'amulet', Ring: 'ring', Belt: 'belt',
  LifeFlask: 'flask', ManaFlask: 'flask', Flask: 'flask', UtilityFlask: 'charm', Charm: 'charm', Jewel: 'jewel',
};
// unique item classes are coarser than base item classes
const UNIQUE_FAMILY = { ...FAMILY, Mace: 'weapon', Sword: 'weapon' };

const outBases = [];
const seenBase = new Set();
for (const [id, b] of Object.entries(bases)) {
  const fam = FAMILY[b.item_class];
  if (!fam || b.release_state !== 'released' || junk(b.name) || !['item', 'flask', 'misc'].includes(b.domain)) continue;
  if (seenBase.has(b.name)) continue;
  seenBase.add(b.name);
  const p = b.properties ?? {};
  const r = b.requirements ?? {};
  const props = {};
  if (p.armour) props.ar = p.armour.min === p.armour.max ? p.armour.min : `${p.armour.min}-${p.armour.max}`;
  if (p.evasion) props.ev = p.evasion.min === p.evasion.max ? p.evasion.min : `${p.evasion.min}-${p.evasion.max}`;
  if (p.energy_shield) props.es = p.energy_shield.min === p.energy_shield.max ? p.energy_shield.min : `${p.energy_shield.min}-${p.energy_shield.max}`;
  if (p.block) props.bl = p.block;
  if (p.physical_damage_max) props.pd = `${p.physical_damage_min}-${p.physical_damage_max}`;
  if (p.attack_time) props.as = +(1000 / p.attack_time).toFixed(2);
  if (p.critical_strike_chance) props.cr = p.critical_strike_chance / 100;
  if (p.life_per_use) props.lf = p.life_per_use;
  if (p.mana_per_use) props.mn = p.mana_per_use;
  outBases.push({
    id: short(id),
    n: b.name,
    c: b.item_class,
    f: fam,
    i: icon(b.visual_identity?.dds_file),
    lv: r.level || undefined,
    rq: r.strength || r.dexterity || r.intelligence ? [r.strength || 0, r.dexterity || 0, r.intelligence || 0] : undefined,
    p: Object.keys(props).length ? props : undefined,
  });
}
outBases.sort((a, b) => (a.lv ?? 0) - (b.lv ?? 0) || a.n.localeCompare(b.n));

const outUniques = [];
const seenUnique = new Set();
for (const u of Object.values(uniques)) {
  const fam = UNIQUE_FAMILY[u.item_class];
  if (!fam || junk(u.name) || u.is_alternate_art || seenUnique.has(u.name)) continue;
  seenUnique.add(u.name);
  const info = uniqueInfo.get(u.name);
  outUniques.push({
    id: u.name,
    n: u.name,
    c: u.item_class,
    f: fam,
    i: icon(u.visual_identity?.dds_file),
    b: info?.b || undefined,
    lv: info?.lv,
    rq: info?.rq,
    im: info?.im.length ? info.im : undefined,
    m: info?.m.length ? info.m : undefined,
  });
}
outUniques.sort((a, b) => a.n.localeCompare(b.n));

writeFileSync(join(outDir, 'gems.json'), JSON.stringify(outGems));
writeFileSync(join(outDir, 'items.json'), JSON.stringify({ bases: outBases, uniques: outUniques }));
const count = (t) => outGems.filter((g) => g.t === t).length;
const withMods = outUniques.filter((u) => u.m).length;
console.log(`uniques with modifiers from poe2db: ${withMods} of ${outUniques.length}`);
console.log(`gems: ${count('a')} active, ${count('p')} spirit, ${count('s')} support · items: ${outBases.length} bases, ${outUniques.length} uniques`);
