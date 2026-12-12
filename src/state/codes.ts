import type { TreeModel } from '../data/model';
import { Build, type Attr } from './build';
import { cloneLoadout, type Loadout } from './loadout';

/**
 * Links from elsewhere. poe2db.tw (and planners that copied the game's own format) put the tree in
 * the last path segment as base64url bytes:
 *   int32 version · int8 class · int8 ascendancy (+ second choice << 2) ·
 *   version ≥ 7: int16 count, then per node int16 id, int16 flags,
 *                [int8 weapon set if flags & 1], [int16 chosen effect if flags & 2]
 *   older:       int8 count, then int16 ids
 */

const ATTR_SKILL: Record<number, Attr> = { 26297: 'str', 14927: 'dex', 57022: 'int' };
const SKILL_OF: Record<Attr, number> = { str: 26297, dex: 14927, int: 57022 };

function b64urlToBytes(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function bytesToB64url(bytes: number[]): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b & 0xff);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

/** Ascendancy ids are the class name plus its slot: "Duelist2" is the Duelist's second. */
function ascAt(model: TreeModel, classIndex: number, slot: number): string | null {
  const c = model.classes[classIndex];
  return c?.ascendancies.find((a) => a.id.match(/^[A-Za-z]+(\d+)$/)?.[1] === String(slot))?.id ?? null;
}

/** A Build from a poe2db-style tree code, or null if it is not one. Keeps `loadout` as it is. */
export function fromTreeCode(model: TreeModel, code: string, loadout?: Loadout): Build | null {
  const bytes = b64urlToBytes(code);
  if (!bytes || bytes.length < 7) return null;
  let o = 0;
  const u8 = () => (o < bytes.length ? bytes[o++] : 0);
  const u16 = () => (u8() << 8) | u8();
  const version = ((u8() << 24) | (u8() << 16) | (u8() << 8) | u8()) >>> 0;
  if (version < 1 || version > 10) return null;
  const classIndex = u8();
  if (!model.classes[classIndex]) return null;
  const ascByte = u8();
  const b = new Build(model);
  b.classIndex = classIndex;
  b.ascId = ascAt(model, classIndex, ascByte & 3);
  if (loadout) {
    // a poe2db link is one tree: it replaces the plan rather than slotting into a stage of it
    b.loadout = cloneLoadout(loadout);
    b.loadout.stages = [];
    b.loadout.stage = 0;
  }
  const add = (id: number, attr?: Attr) => {
    const n = model.nodes.get(id);
    if (!n || !b.isAvailable(n)) return;
    b.allocated.add(id);
    if (n.isAttribute) b.attrChoice.set(id, attr ?? b.defaultAttr());
  };
  if (version >= 7) {
    const n = u16();
    for (let i = 0; i < n && o < bytes.length; i++) {
      const id = u16();
      const flags = u16();
      if (flags & 1) u8();
      const effect = flags & 2 ? u16() : 0;
      add(id, ATTR_SKILL[effect]);
    }
  } else {
    const n = u8();
    for (let i = 0; i < n && o + 1 < bytes.length; i++) add(u16());
  }
  b.allocated.add(b.cls!.startNode);
  if (b.asc) b.allocated.add(b.asc.startNode);
  return b;
}

/** The tree as a poe2db link (the loadout does not travel: poe2db has nowhere to put it). */
export function toPoe2dbUrl(build: Build): string | null {
  if (!build.cls) return null;
  const slot = Number(build.ascId?.match(/^[A-Za-z]+(\d+)$/)?.[1] ?? 0);
  const ids = [...build.allocated].filter((id) => {
    const n = build.model.nodes.get(id)!;
    return n.kind !== 'classStart' && n.kind !== 'ascStart';
  });
  const bytes = [0, 0, 0, 7, build.classIndex, slot, ids.length >> 8, ids.length & 0xff];
  for (const id of ids) {
    const n = build.model.nodes.get(id)!;
    const attr = n.isAttribute ? build.attrChoice.get(id) : undefined;
    bytes.push(id >> 8, id & 0xff, 0, attr ? 2 : 0);
    if (attr) bytes.push(SKILL_OF[attr] >> 8, SKILL_OF[attr] & 0xff);
  }
  return `https://poe2db.tw/us/passive-skill-tree/${bytesToB64url(bytes)}`;
}

/**
 * Turn whatever was pasted (a Pathweaver link or its hash, a poe2db link, or a bare tree code)
 * into a Pathweaver share code. Null when nothing in it is recognisable.
 */
export function importCode(model: TreeModel, text: string, loadout?: Loadout): { code: string; source: 'pathweaver' | 'poe2db' } | null {
  const t = text.trim();
  if (!t) return null;
  const hash = t.includes('#') ? t.slice(t.indexOf('#') + 1) : t;
  if (/(^|&)c=\d+/.test(hash)) {
    const b = new Build(model);
    if (b.decode(hash, true)) return { code: b.encode(), source: 'pathweaver' };
  }
  const seg = t.split(/[?#]/)[0].replace(/\/+$/, '').split('/').pop() ?? '';
  const b = /^[A-Za-z0-9_-]+=*$/.test(seg) ? fromTreeCode(model, seg, loadout) : null;
  return b ? { code: b.encode(), source: 'poe2db' } : null;
}
