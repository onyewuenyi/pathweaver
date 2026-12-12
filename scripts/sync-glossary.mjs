// Builds public/glossary/ from poe2db.tw: every keyword definition, plus a card for each skill the
// passive tree can grant. The app never links out to poe2db; it reads this file instead.
//
//   node scripts/sync-glossary.mjs            use cached pages where present
//   node scripts/sync-glossary.mjs --refresh  fetch everything again
//
// Pages are cached in vendor/poe2db-cache so re-runs do not hit the site again. The output is
// committed, so `npm run dev` and `npm run build` never depend on poe2db being reachable.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = join(root, 'vendor', 'poe2db-cache');
const outDir = join(root, 'public', 'glossary');
const iconDir = join(outDir, 'icons');
const SITE = 'https://poe2db.tw/us/';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const refresh = process.argv.includes('--refresh');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const d of [cacheDir, outDir, iconDir]) mkdirSync(d, { recursive: true });

let lastFetch = 0;
/** GET with an on-disk cache and a pause between live requests. Returns null on 404. */
async function get(url, { binary = false } = {}) {
  const file = join(cacheDir, createHash('sha1').update(url).digest('hex') + (binary ? '.bin' : '.html'));
  if (!refresh && existsSync(file)) {
    const buf = readFileSync(file);
    if (!buf.length) return null;
    return binary ? buf : buf.toString('utf8');
  }
  const wait = lastFetch + 350 - Date.now();
  if (wait > 0) await sleep(wait);
  let res;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, { headers: { 'user-agent': UA, accept: binary ? '*/*' : 'text/html' }, redirect: 'follow' });
    lastFetch = Date.now();
    if (res.status !== 429 && res.status < 500) break;
    if (attempt >= 3) throw new Error(`${res.status} from ${url}`);
    await sleep(1500 * (attempt + 1));
  }
  if (res.status === 404) {
    writeFileSync(file, '');
    return null;
  }
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(file, buf);
  return binary ? buf : buf.toString('utf8');
}

// ------------------------------------------------------------------ what the tree refers to

const tree = JSON.parse(readFileSync(join(root, 'public', 'tree', 'data.json'), 'utf8'));
const treeForms = new Map(); // keyword id -> Set of display forms used on the tree
const skillNames = new Set();
const exportSkills = new Map(); // skill name -> GGG's own level-1 card, used when poe2db has no page

const noteMarkup = (s) => {
  for (const m of String(s ?? '').matchAll(/\[([^\]|]+)(?:\|([^\]]+))?\]/g)) {
    if (!treeForms.has(m[1])) treeForms.set(m[1], new Set());
    treeForms.get(m[1]).add(m[2] ?? m[1]);
  }
};
const noteSkill = (g) => {
  const name = g?.typeLine || g?.baseType;
  if (!name) return;
  skillNames.add(name);
  exportSkills.set(name, g);
  const walk = (v) => {
    if (typeof v === 'string') noteMarkup(v);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(g);
};
for (const n of [...Object.values(tree.nodes), ...Object.values(tree.skillOverrides)]) {
  const lines = [...(n.stats ?? []), ...(n.variantEffects ?? []).flatMap((v) => v.stats ?? [])];
  for (const s of lines) {
    noteMarkup(s);
    const m = s.match(/^Grants Skill: <underline>\{(.+?)\}/);
    if (m) skillNames.add(m[1]);
  }
  noteSkill(n.grantedSkill);
  for (const v of n.variantEffects ?? []) noteSkill(v.grantedSkill);
}

// ------------------------------------------------------------------ keyword index

console.log('[glossary] reading the keyword index…');
const indexHtml = await get(`${SITE}Keywords`);
if (!indexHtml) throw new Error('Keywords page not found');

const headerUrl = indexHtml.match(/<script src="([^"]*poedb_header[^"]*\.js)"/)?.[1];
if (!headerUrl) throw new Error('Could not find the site script that lists keyword ids');
const headerJs = await get(headerUrl);
// The PoE2 id -> page-title table (the smaller sibling table is for the PoE1 site).
const tables = [...headerJs.matchAll(/validKeywords\d\s*=\s*(\{.*?\});/g)].map((m) => JSON.parse(m[1]));
const idToTitle = tables.sort((a, b) => Object.keys(b).length - Object.keys(a).length)[0];
if (!idToTitle || Object.keys(idToTitle).length < 300) throw new Error('Keyword id table looks wrong');

const decodeEntities = (s) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&ndash;|&mdash;/g, '—')
    .replace(/&#0?39;|&apos;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

const entries = [...indexHtml.matchAll(/<a href="([^"]+)" class="strong fontinSmallCaps">([^<]*)<\/a><div class="fontinRegular">(.*?)<\/div><\/div><\/div><\/div>/gs)].map((m) => ({
  slug: m[1],
  title: decodeEntities(m[2]).trim(),
  html: m[3],
}));
if (entries.length < 300) throw new Error(`Only ${entries.length} keyword entries parsed — the page layout probably changed`);
const entryByTitle = new Map(entries.map((e) => [e.title.toLowerCase(), e]));

// ------------------------------------------------------------------ nested keyword links
//
// A link inside a definition carries an opaque token rather than the keyword id. The token is the
// text "Data\KeywordPopups/<Id>" XORed with a fixed byte sequence, so the sequence is recovered
// here from links whose id is obvious (the link text, minus spaces, is itself a known id) and
// then used to read every other token. If the scheme ever changes this recovers nothing, and the
// script falls back to matching links by their text.

const PREFIX = 'Data\\KeywordPopups/';
const tokenBytes = (hover) => {
  if (!hover.startsWith('?s=')) return null;
  try {
    return Buffer.from('A' + decodeURIComponent(hover.slice(3)), 'base64').subarray(3);
  } catch {
    return null;
  }
};

const pages = []; // every html blob that may hold tokens, so they share one calibration
const linkRe = /<(span|a)\b[^>]*class="KeywordPopups"[^>]*data-hover="([^"]+)"[^>]*>(.*?)<\/\1>/gs;
const stripTags = (s) => decodeEntities(s.replace(/<[^>]+>/g, ''));

const key = [];
function calibrate(html) {
  const votes = [];
  const vote = (i, v) => {
    votes[i] ??= new Map();
    votes[i].set(v, (votes[i].get(v) ?? 0) + 1);
  };
  for (const m of html.matchAll(linkRe)) {
    const c = tokenBytes(m[2]);
    if (!c) continue;
    for (let i = 0; i < PREFIX.length && i < c.length; i++) vote(i, c[i] ^ PREFIX.charCodeAt(i));
    const id = stripTags(m[3]).replace(/[\s'-]/g, '');
    if (!(id in idToTitle) || c.length !== PREFIX.length + id.length) continue;
    for (let i = 0; i < id.length; i++) vote(PREFIX.length + i, c[PREFIX.length + i] ^ id.charCodeAt(i));
  }
  votes.forEach((m, i) => {
    const [best, n] = [...m].sort((a, b) => b[1] - a[1])[0];
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    if (key[i] === undefined && n / total > 0.6) key[i] = best;
  });
}

const tokenCache = new Map();
/** Keyword id for a hover token, or null. Extends the key when a longer id is pinned down. */
function idOfToken(hover) {
  if (tokenCache.has(hover)) return tokenCache.get(hover);
  let out = null;
  const c = tokenBytes(hover);
  if (c && c.length > PREFIX.length) {
    let known = '';
    for (let i = 0; i < c.length && key[i] !== undefined; i++) known += String.fromCharCode(c[i] ^ key[i]);
    if (known.startsWith(PREFIX)) {
      const head = known.slice(PREFIX.length);
      const len = c.length - PREFIX.length;
      if (head.length === len) out = head in idToTitle ? head : null;
      else {
        const fits = Object.keys(idToTitle).filter((id) => id.length === len && id.startsWith(head));
        if (fits.length === 1 && head.length >= 6) {
          out = fits[0];
          for (let i = 0; i < len; i++) key[PREFIX.length + i] ??= c[PREFIX.length + i] ^ out.charCodeAt(i);
        }
      }
    }
  }
  if (out) tokenCache.set(hover, out);
  return out;
}

// Text fallback: display form -> id, from titles, from the tree's own markup, and from every
// token that did decode.
const formToId = new Map();
const addForm = (text, id) => {
  const k = text.trim().toLowerCase();
  if (k && !formToId.has(k)) formToId.set(k, id);
};

function buildForms() {
  for (const [id, forms] of treeForms) if (id in idToTitle) for (const f of forms) addForm(f, id);
  for (const html of pages) {
    for (const m of html.matchAll(linkRe)) {
      const id = idOfToken(m[2]);
      if (id) addForm(stripTags(m[3]), id);
    }
  }
  for (const [id, title] of Object.entries(idToTitle)) if (title) addForm(title, id);
  for (const id of Object.keys(idToTitle)) addForm(id.replace(/([a-z])([A-Z])/g, '$1 $2'), id);
}

let unresolved = 0;
/** poe2db html -> the bracket markup GGG's export uses: "[Id|shown text]", newlines for breaks. */
function toMarkup(html) {
  let s = html
    .replace(/<span[^>]*class="[^"]*\bcollapse\b[^"]*"[^>]*>.*?<\/span>/gs, '')
    .replace(linkRe, (_, _tag, hover, inner) => {
      const text = stripTags(inner).replace(/[[\]|]/g, '');
      const id = idOfToken(hover) ?? formToId.get(text.trim().toLowerCase());
      if (!id) {
        unresolved++;
        return text;
      }
      return id === text ? `[${id}]` : `[${id}|${text}]`;
    })
    .replace(/<br\s*\/?>\s*/g, '\n')
    .replace(/<\/(p|div|li)>/g, '\n')
    .replace(/<[^>]+>/g, '');
  s = decodeEntities(s).replace(/\[DNT(-UNUSED)?\]\s*/g, '');
  return s
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ------------------------------------------------------------------ skills

// poe2db page names drop apostrophes: "Navira's Well" -> Naviras_Well
const slugOf = (name) => encodeURIComponent(name.replace(/['’]/g, '').replace(/ /g, '_'));

console.log(`[glossary] fetching ${skillNames.size} granted skills…`);
const skillPages = new Map();
for (const name of [...skillNames].sort()) {
  const html = await get(`${SITE}${slugOf(name)}`);
  const at = html ? html.indexOf('class="newItemPopup GemPopup') : -1;
  if (at < 0) {
    console.log(`  · no poe2db card for "${name}", using the tree export's`);
    continue;
  }
  let end = html.indexOf('class="itemboximage"', at);
  if (end < 0) end = html.indexOf('class="newItemPopup', at + 30);
  if (end < 0) end = at + 20000;
  const block = html.slice(at, end);
  skillPages.set(name, block);
  pages.push(block);
}

pages.push(indexHtml);
calibrate(pages.join('\n'));
for (const html of pages) for (const m of html.matchAll(linkRe)) idOfToken(m[2]); // extends the key
for (const html of pages) for (const m of html.matchAll(linkRe)) idOfToken(m[2]);
buildForms();
console.log(`[glossary] link key recovered for ${key.filter((k) => k !== undefined).length} bytes, ${tokenCache.size} distinct links read`);

const divs = (html, cls) => [...html.matchAll(new RegExp(`<div class="${cls}">(.*?)</div>`, 'gs'))].map((m) => m[1]);

async function icon(url) {
  if (!url) return null;
  const name = decodeURIComponent(url.split('/').pop().split('?')[0]).replace(/[^\w.-]/g, '_');
  const file = join(iconDir, name);
  if (refresh || !existsSync(file)) {
    const buf = await get(url, { binary: true });
    if (!buf) return null;
    writeFileSync(file, buf);
  }
  return name;
}

async function parseSkill(name, block) {
  const out = { name, source: 'poe2db' };
  out.icon = await icon(block.match(/<img[^>]*class="gemSkill"[^>]*src="([^"]+)"/)?.[1]);
  const type = block.match(/<div class="itemName typeLine">\s*<span class="lc">(.*?)<\/span>\s*<\/div>/s)?.[1];
  const sections = block.split(/<div class="hybridHeader gemTabs">/);
  const head = sections[0];
  const props = divs(head, 'property').map(toMarkup).filter(Boolean);
  // the first property line is the skill's tag list
  const tags = [type ? toMarkup(type) : '', props.length && !props[0].includes(':') ? props.shift() : ''].filter(Boolean).join(', ');
  out.tags = tags;
  out.props = props;
  const req = divs(head, 'requirements').map(toMarkup)[0];
  if (req) out.requires = req.replace(/^Requires:\s*/, '');
  const desc = divs(head, 'secDescrText').map(toMarkup)[0];
  if (desc) out.desc = desc;

  out.sets = [];
  out.quality = divs(head, 'qualityMod').map(toMarkup).filter(Boolean);
  // a skill with one stat set lists it straight after the description, without a titled section
  const headStats = divs(head, 'explicitMod').map(toMarkup).filter(Boolean);
  if (headStats.length) out.sets.push({ title: name, props: [], stats: headStats });
  for (const sec of sections.slice(1)) {
    const title = toMarkup(sec.match(/<span class="ItemType[^"]*">(.*?)<\/span>/s)?.[1] ?? '');
    const stats = divs(sec, 'explicitMod').map(toMarkup).filter(Boolean);
    const sprops = divs(sec, 'property').map(toMarkup).filter(Boolean);
    out.quality.push(...divs(sec, 'qualityMod').map(toMarkup).filter(Boolean));
    if (stats.length || sprops.length) out.sets.push({ title, props: sprops, stats });
  }
  const note = block.match(/<div class="default fst-italic">(.*?)<\/div>/s)?.[1];
  if (note && toMarkup(note)) out.note = toMarkup(note);
  return out;
}

/** GGG's own card from the tree export: level 1 values only, but always present. */
function exportSkill(name, g) {
  const out = { name, source: 'export', icon: null, tags: '', props: [], sets: [], quality: [] };
  for (const p of g.properties ?? []) {
    const vals = (p.values ?? []).map((v) => v[0]).join(', ');
    if (!vals && !out.tags) out.tags = p.name;
    else if (vals) out.props.push(p.name.includes('{0}') ? p.name.replace('{0}', vals) : `${p.name}: ${vals}`);
  }
  if (g.secDescrText) out.desc = g.secDescrText;
  for (const tab of g.gemTabs ?? []) {
    for (const page of tab.pages ?? []) {
      const stats = page.stats ?? [];
      const sprops = (page.properties ?? []).map((p) => {
        const vals = (p.values ?? []).map((v) => v[0]).join(', ');
        return vals ? (p.name.includes('{0}') ? p.name.replace('{0}', vals) : `${p.name}: ${vals}`) : p.name;
      });
      if (stats.length || sprops.length) out.sets.push({ title: page.skillName ?? '', props: sprops, stats });
    }
  }
  if (g.descrText) out.note = g.descrText;
  return out;
}

const skills = {};
for (const name of [...skillNames].sort()) {
  const block = skillPages.get(name);
  const g = exportSkills.get(name);
  let s = block ? await parseSkill(name, block) : g ? exportSkill(name, g) : null;
  if (!s) {
    console.log(`  ! nothing known about "${name}"`);
    continue;
  }
  if (s.source === 'poe2db' && g) {
    const own = exportSkill(name, g);
    if (!s.sets.length && !s.desc) s = own;
    else if (!s.sets.length && own.sets.length) {
      // poe2db lists no stat lines for some skills; GGG's export still has them at gem level 1
      s.sets = own.sets;
      s.setsAtLevel1 = true;
    }
  }
  skills[name] = s;
}

// ------------------------------------------------------------------ keywords

const keywords = {};
let missing = 0;
for (const [id, title] of Object.entries(idToTitle)) {
  if (!title) continue;
  const e = entryByTitle.get(title.toLowerCase());
  if (!e) {
    missing++;
    continue;
  }
  const text = toMarkup(e.html);
  if (text) keywords[id] = { name: title, text };
}

// Which keywords does the tree use that still have no definition?
const gaps = [...treeForms.keys()].filter((id) => !keywords[id]);

const out = {
  source: 'poe2db.tw',
  generated: new Date().toISOString().slice(0, 10),
  keywords,
  skills,
};
writeFileSync(join(outDir, 'glossary.json'), JSON.stringify(out));
const kb = (Buffer.byteLength(JSON.stringify(out)) / 1024).toFixed(0);
console.log(
  `[glossary] ${Object.keys(keywords).length} keywords (${missing} ids without an entry), ${Object.keys(skills).length} skills, ${unresolved} unlinked references → public/glossary/glossary.json (${kb} KB)`,
);
if (gaps.length) console.log(`[glossary] tree keywords without a definition (${gaps.length}): ${gaps.join(', ')}`);
