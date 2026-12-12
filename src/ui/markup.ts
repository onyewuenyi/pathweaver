import type { Codex } from '../data/glossary';
import { h } from './dom';

// Renders the bracket markup shared by the tree export and the glossary:
//   [Guard]  [Hit|Hits]             a keyword, shown as its id or as the text after the bar
//   <underline>{Summon Squire}      a skill (or item) the line grants
// Keywords and skills the glossary knows become links; everything else is plain text.

const TOKEN = /\[([^\]|]+)(?:\|([^\]]+))?\]|<\w+>\{([^}]*)\}/g;
/** A number, or a "(6—120)" range across gem levels. */
const NUMBER = /\([+-]?\d+(?:\.\d+)?—[+-]?\d+(?:\.\d+)?\)%?|[+-]?\d+(?:\.\d+)?%?/g;

export interface MarkupOptions {
  /** Links can be followed. When false (the hover tooltip) keywords are only marked. */
  interactive?: boolean;
  /** Embolden numbers, as stat lines do. Prose reads better without it. */
  numbers?: boolean;
}

function pushText(out: (Node | string)[], text: string, numbers: boolean) {
  if (!numbers) {
    if (text) out.push(text);
    return;
  }
  let last = 0;
  for (const m of text.matchAll(NUMBER)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h('b', null, m[0]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
}

export function markup(text: string, codex: Codex | null, opts: MarkupOptions = {}): DocumentFragment {
  const { interactive = true, numbers = true } = opts;
  const out: (Node | string)[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) pushText(out, text.slice(last, m.index), numbers);
    last = m.index + m[0].length;
    if (m[3] !== undefined) {
      const skill = codex?.skill(m[3]);
      if (skill) out.push(link('skill', skill.name, m[3], interactive));
      else out.push(h('u', null, m[3]));
      continue;
    }
    const shown = m[2] ?? m[1];
    if (codex?.keyword(m[1])) out.push(link('kw', m[1], shown, interactive));
    else pushText(out, shown, numbers);
  }
  if (last < text.length) pushText(out, text.slice(last), numbers);
  const frag = document.createDocumentFragment();
  frag.append(...out);
  return frag;
}

function link(kind: 'kw' | 'skill', target: string, shown: string, interactive: boolean): HTMLElement {
  if (!interactive) return h('span', { class: `kw${kind === 'skill' ? ' skill' : ''}` }, shown);
  // an anchor rather than a button so long keywords can wrap mid-phrase
  return h('a', { class: `kw${kind === 'skill' ? ' skill' : ''}`, role: 'button', tabindex: '0', [`data-${kind}`]: target }, shown);
}

/** Skill names granted by a set of stat lines, in order, without repeats. */
export function grantedSkills(lines: string[], codex: Codex): string[] {
  const seen = new Set<string>();
  for (const s of lines) {
    for (const m of s.matchAll(/<underline>\{([^}]*)\}/g)) {
      const skill = codex.skill(m[1]);
      if (skill) seen.add(skill.name);
    }
  }
  return [...seen];
}

/** Keyword ids used by a set of stat lines, in order of first use. */
export function keywordsIn(lines: string[], codex: Codex): string[] {
  const seen = new Set<string>();
  for (const s of lines) for (const m of s.matchAll(/\[([^\]|]+)(?:\|[^\]]+)?\]/g)) if (codex.keyword(m[1])) seen.add(m[1]);
  return [...seen];
}
