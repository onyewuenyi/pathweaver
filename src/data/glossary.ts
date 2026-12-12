import type { Build } from '../state/build';
import type { TreeModel, TreeNode } from './model';

// The game's own glossary, as gathered by scripts/sync-glossary.mjs from poe2db.tw. All text uses
// the same bracket markup as the tree export: "[Id]" or "[Id|shown text]" marks a keyword.

export interface KeywordEntry {
  id: string;
  name: string;
  text: string;
}

export interface SkillSet {
  title: string;
  props: string[];
  stats: string[];
}

export interface SkillEntry {
  name: string;
  source: 'poe2db' | 'export';
  /** File name under glossary/icons/, when one was found. */
  icon: string | null;
  tags: string;
  props: string[];
  requires?: string;
  desc?: string;
  sets: SkillSet[];
  quality: string[];
  note?: string;
  setsAtLevel1?: boolean;
}

interface RawGlossary {
  source: string;
  generated: string;
  keywords: Record<string, { name: string; text: string }>;
  skills: Record<string, SkillEntry>;
}

const BASE = 'glossary/';
const GRANT = /<underline>\{([^}]*)\}/g;

/** Keyword and skill reference, plus where each one turns up on the passive tree. */
export class Codex {
  readonly keywords = new Map<string, KeywordEntry>();
  private skills = new Map<string, SkillEntry>();
  readonly source: string;
  readonly generated: string;
  /** keyword id -> ids of the entries whose text links to it; built on first use */
  private backrefs: Map<string, string[]> | null = null;

  constructor(raw: RawGlossary | null) {
    this.source = raw?.source ?? '';
    this.generated = raw?.generated ?? '';
    for (const [id, k] of Object.entries(raw?.keywords ?? {})) this.keywords.set(id, { id, ...k });
    for (const s of Object.values(raw?.skills ?? {})) this.skills.set(s.name.toLowerCase(), s);
  }

  /** Never rejects: without the glossary the tree still works, keywords just are not links. */
  static async load(url = `${BASE}glossary.json`): Promise<Codex> {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      return new Codex((await res.json()) as RawGlossary);
    } catch (e) {
      console.warn('Glossary unavailable', e);
      return new Codex(null);
    }
  }

  keyword(id: string): KeywordEntry | undefined {
    return this.keywords.get(id);
  }

  /** Other entries whose definition refers to this keyword, one per display name. */
  mentionedBy(id: string): KeywordEntry[] {
    if (!this.backrefs) {
      this.backrefs = new Map();
      for (const k of this.keywords.values()) {
        const seen = new Set<string>();
        for (const m of k.text.matchAll(/\[([^\]|]+)(?:\|[^\]]+)?\]/g)) {
          const to = m[1];
          if (to === k.id || seen.has(to) || !this.keywords.has(to)) continue;
          seen.add(to);
          if (!this.backrefs.has(to)) this.backrefs.set(to, []);
          this.backrefs.get(to)!.push(k.id);
        }
      }
    }
    const names = new Set<string>([this.keywords.get(id)?.name ?? '']);
    const out: KeywordEntry[] = [];
    for (const from of this.backrefs.get(id) ?? []) {
      const k = this.keywords.get(from)!;
      if (names.has(k.name)) continue;
      names.add(k.name);
      out.push(k);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The tree and poe2db disagree on capitalisation for a few names, so lookups ignore case. */
  skill(name: string): SkillEntry | undefined {
    return this.skills.get(name.toLowerCase());
  }

  get skillList(): SkillEntry[] {
    return [...this.skills.values()];
  }

  iconUrl(s: SkillEntry): string | null {
    return s.icon ? `${BASE}icons/${s.icon}` : null;
  }

  /** Every stat line a node can show for this build, variants included. */
  private static lines(n: TreeNode, build: Build): string[] {
    const v = build.view(n);
    return n.variants.length ? [...v.stats, ...n.variants.flat()] : v.stats;
  }

  /** Nodes of the current class's tree whose text uses a keyword. */
  nodesWithKeyword(id: string, model: TreeModel, build: Build): TreeNode[] {
    const a = `[${id}]`;
    const b = `[${id}|`;
    return model.nodeList.filter((n) => build.isAvailable(n) && Codex.lines(n, build).some((s) => s.includes(a) || s.includes(b)));
  }

  /** Nodes of the current class's tree that grant a skill. */
  nodesGrantingSkill(name: string, model: TreeModel, build: Build): TreeNode[] {
    const want = name.toLowerCase();
    return model.nodeList.filter(
      (n) => build.isAvailable(n) && Codex.lines(n, build).some((s) => [...s.matchAll(GRANT)].some((m) => m[1].toLowerCase() === want)),
    );
  }

  /** Glossary entries whose name matches a search, best first. */
  find(query: string, limit = 5): { keywords: KeywordEntry[]; skills: SkillEntry[] } {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return { keywords: [], skills: [] };
    const rank = (name: string) => {
      const n = name.toLowerCase();
      return n === q ? 0 : n.startsWith(q) ? 1 : n.split(/\s+/).some((w) => w.startsWith(q)) ? 2 : n.includes(q) ? 3 : -1;
    };
    const pick = <T extends { name: string }>(items: Iterable<T>) =>
      [...items]
        .map((item) => ({ item, r: rank(item.name) }))
        .filter((x) => x.r >= 0)
        .sort((a, b) => a.r - b.r || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name))
        .slice(0, limit)
        .map((x) => x.item);
    // several ids can share one display name ("Rare" the monster, "Rare" the item): keep the first
    const seen = new Set<string>();
    const unique = [...this.keywords.values()].filter((k) => (seen.has(k.name) ? false : (seen.add(k.name), true)));
    return { keywords: pick(unique), skills: pick(this.skills.values()) };
  }
}
