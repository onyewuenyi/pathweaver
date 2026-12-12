import { artUrl, Catalog, GEM_COLOUR, gemName } from '../data/catalog';
import type { Build } from '../state/build';
import { gemGrade } from '../state/loadout';
import type { TreeModel } from '../data/model';
import { themeFor } from '../theme';
import { classThumb } from './sprites';

const W = 1200;
const H = 630;
const DISPLAY = "'Cinzel Variable', Cinzel, Georgia, serif";
const UI = "'Inter Variable', Inter, system-ui, -apple-system, 'Segoe UI', sans-serif";

/** An image that never fails: a broken or blocked one resolves to null. */
function loadImage(src: string, cors: boolean): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((res) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
    setTimeout(() => res(null), 4000);
  });
}

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Shorten text to fit a width, with an ellipsis. */
function fit(g: CanvasRenderingContext2D, text: string, width: number): string {
  if (g.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** The whole tree as specks, with the build's paths and nodes lit in the class colour. */
function drawTree(g: CanvasRenderingContext2D, model: TreeModel, build: Build, cx: number, cy: number, radius: number, accent: string) {
  // frame the build, not the whole tree: up to 3× closer, never past the tree's own edge
  const b = model.bounds;
  const whole = (radius * 2) / Math.max(b.maxX - b.minX, b.maxY - b.minY);
  let mx = (b.minX + b.maxX) / 2;
  let my = (b.minY + b.maxY) / 2;
  let k = whole;
  const mine = [...build.allocated].map((id) => model.nodes.get(id)!).filter((n) => !n.ascendancy);
  if (mine.length > 1) {
    const xs = mine.map((n) => n.x);
    const ys = mine.map((n) => n.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    k = Math.min(whole * 3, Math.max(whole, (radius * 1.5) / Math.max(x1 - x0, y1 - y0, 1)));
    const t = (k - whole) / (whole * 2);
    mx += ((x0 + x1) / 2 - mx) * Math.min(1, t * 1.6);
    my += ((y0 + y1) / 2 - my) * Math.min(1, t * 1.6);
  }
  const at = (x: number, y: number): [number, number] => [cx + (x - mx) * k, cy + (y - my) * k];
  const dots = Math.sqrt(k / whole);

  g.save();
  g.beginPath();
  g.arc(cx, cy, radius + 14, 0, Math.PI * 2);
  g.clip();
  for (const n of model.nodeList) {
    if (n.kind === 'mastery' || n.kind === 'classStart' || n.ascendancy) continue;
    const [x, y] = at(n.x, n.y);
    const r = (n.kind === 'keystone' ? 2.2 : n.kind === 'notable' || n.kind === 'jewel' ? 1.5 : 0.9) * dots;
    g.fillStyle = n.kind === 'keystone' ? 'rgba(255,220,160,.5)' : n.kind === 'notable' ? 'rgba(220,196,140,.32)' : 'rgba(160,172,220,.2)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  g.strokeStyle = rgba(accent, 0.95);
  g.lineWidth = 2;
  g.lineCap = 'round';
  g.shadowColor = rgba(accent, 0.8);
  g.shadowBlur = 8;
  for (const e of model.edges) {
    if (e.hidden || !build.allocated.has(e.a) || !build.allocated.has(e.b)) continue;
    const A = model.nodes.get(e.a)!;
    const B = model.nodes.get(e.b)!;
    if (A.kind === 'classStart' || B.kind === 'classStart' || A.ascendancy) continue;
    const [x1, y1] = at(A.x, A.y);
    const [x2, y2] = at(B.x, B.y);
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  }
  for (const id of build.allocated) {
    const n = model.nodes.get(id)!;
    if (n.kind === 'classStart' || n.kind === 'mastery' || n.ascendancy) continue;
    const [x, y] = at(n.x, n.y);
    const big = (n.kind === 'keystone' ? 5 : n.kind === 'notable' || n.kind === 'jewel' ? 3.6 : 2.2) * Math.min(1.5, dots);
    g.fillStyle = n.kind === 'keystone' || n.kind === 'notable' ? '#fff3d6' : rgba(accent, 1);
    g.beginPath();
    g.arc(x, y, big, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();

  // fade the frame's edge out (the tree is drawn on its own layer, so this only takes alpha away)
  const fade = g.createRadialGradient(cx, cy, radius * 0.72, cx, cy, radius + 14);
  fade.addColorStop(0, 'rgba(0,0,0,1)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.globalCompositeOperation = 'destination-in';
  g.fillStyle = fade;
  g.fillRect(cx - radius - 20, cy - radius - 20, radius * 2 + 40, radius * 2 + 40);
  g.globalCompositeOperation = 'source-over';
}

/**
 * A 1200×630 picture of the build, the size link previews and chat embeds expect: the tree
 * with the build lit on it, then class, level, skills and keystones beside it.
 */
export async function buildCard(model: TreeModel, build: Build): Promise<Blob | null> {
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  const cls = build.cls;
  const accent = themeFor(cls?.name).accent;
  const l = build.loadout;
  const cat = Catalog.peek() ?? (await Catalog.load());

  // ground
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#080a12');
  bg.addColorStop(1, '#0d1020');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(315, 315, 0, 315, 315, 360);
  glow.addColorStop(0, rgba(accent, 0.16));
  glow.addColorStop(1, rgba(accent, 0));
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  const layer = document.createElement('canvas');
  layer.width = W;
  layer.height = H;
  drawTree(layer.getContext('2d')!, model, build, 315, 315, 280, accent);
  g.drawImage(layer, 0, 0);

  // portrait
  const x0 = 640;
  const thumb = cls ? await classThumb(cls.name, build.asc?.artIndex ?? 0) : null;
  const portrait = thumb ? await loadImage(thumb, false) : null;
  if (portrait) {
    g.save();
    g.beginPath();
    g.arc(x0 + 44, 86, 44, 0, Math.PI * 2);
    g.clip();
    g.drawImage(portrait, x0, 42, 88, 88);
    g.restore();
    g.strokeStyle = rgba(accent, 0.7);
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x0 + 44, 86, 45, 0, Math.PI * 2);
    g.stroke();
  }

  // title
  const tx = x0 + (portrait ? 108 : 0);
  const tw = W - 48 - tx;
  g.fillStyle = '#f4ecd8';
  g.textBaseline = 'alphabetic';
  const title = l.name || `${build.asc?.name ?? cls?.name ?? 'Pathweaver'} build`;
  let size = 34;
  g.font = `600 ${size}px ${DISPLAY}`;
  while (size > 22 && g.measureText(title).width > tw) g.font = `600 ${(size -= 2)}px ${DISPLAY}`;
  g.fillText(fit(g, title, tw), tx, 82);
  g.font = `500 17px ${UI}`;
  g.fillStyle = rgba(accent, 1);
  g.fillText(fit(g, `Level ${l.level} ${cls?.name ?? ''}${build.asc ? ` · ${build.asc.name}` : ''}`, tw), tx, 112);

  // figures
  const used = build.pointsUsed();
  const figs: [string, string][] = [
    [`${used.main}`, 'passive points'],
    [`${used.asc}`, 'ascendancy'],
    [`${l.skills.length}`, l.skills.length === 1 ? 'skill' : 'skills'],
  ];
  if (l.stages.length) figs.push([`${l.stages.length}`, 'stages']);
  let fx = x0;
  for (const [v, label] of figs) {
    g.font = `600 26px ${DISPLAY}`;
    g.fillStyle = '#f4ecd8';
    g.fillText(v, fx, 178);
    g.font = `400 13px ${UI}`;
    g.fillStyle = 'rgba(200,205,225,.6)';
    g.fillText(label, fx, 198);
    fx += Math.max(g.measureText(label).width, 40) + 34;
  }

  // the main equipment, drawn as a row of item art near the foot when there is any
  const GEAR_ORDER = ['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots', 'amulet', 'ring1', 'ring2', 'belt'] as const;
  const worn = GEAR_ORDER.map((id) => l.gear[id]).filter((it): it is NonNullable<typeof it> => !!it);
  const hasGear = worn.length > 0;

  // skills
  let y = 240;
  // keystones and ascendancy notables; a build with neither shows its notables instead
  const taken = [...build.allocated].map((id) => model.nodes.get(id)!);
  const big = taken.filter((n) => n.kind === 'keystone' || (n.ascendancy && n.kind === 'notable'));
  // with no gear, five skills fill the column: keep a line for the keystones when there are any
  const skills = l.skills.slice(0, hasGear ? 3 : big.length ? 4 : 5);
  const icons = await Promise.all(skills.map((s) => loadImage(artUrl(cat?.gems.get(s.gem)?.i ?? ''), true)));
  skills.forEach((s, i) => {
    const gem = cat?.gems.get(s.gem);
    const colour = gem ? GEM_COLOUR[gem.c] : '#8890a8';
    g.fillStyle = rgba(colour, 0.18);
    g.strokeStyle = rgba(colour, 0.8);
    g.lineWidth = 1.5;
    g.beginPath();
    g.roundRect(x0, y, 40, 40, 9);
    g.fill();
    g.stroke();
    const icon = icons[i];
    if (icon) g.drawImage(icon, x0 + 3, y + 3, 34, 34);
    else {
      g.fillStyle = colour;
      g.font = `600 17px ${DISPLAY}`;
      g.fillText(gem ? gem.n.slice(0, 1) : '?', x0 + 13, y + 27);
    }
    g.fillStyle = '#eef0f8';
    g.font = `600 17px ${UI}`;
    const title = fit(g, gemName(s.gem, gem), W - 48 - x0 - 54 - 120);
    g.fillText(title, x0 + 54, y + 18);
    const grade = gemGrade(s);
    if (grade) {
      const nx = x0 + 54 + g.measureText(title).width + 10;
      g.font = `500 13px ${UI}`;
      g.fillStyle = 'rgba(226,201,143,.85)';
      g.fillText(grade, nx, y + 18);
    }
    const sup = s.supports.map((id) => gemName(id, cat?.gems.get(id)));
    if (sup.length) {
      g.fillStyle = 'rgba(200,205,225,.62)';
      g.font = `400 13.5px ${UI}`;
      g.fillText(fit(g, sup.join(' · '), W - 48 - x0 - 54), x0 + 54, y + 36);
    }
    y += 54;
  });
  if (l.skills.length > skills.length) {
    g.fillStyle = 'rgba(200,205,225,.5)';
    g.font = `400 13px ${UI}`;
    g.fillText(`and ${l.skills.length - skills.length} more`, x0 + 54, y + 4);
    y += 22;
  }

  const pool = big.length ? big : taken.filter((n) => n.kind === 'notable');
  const named = pool.map((n) => build.view(n).name);
  // the lowest baseline this block may use: above the equipment heading, or the footer
  const floor = hasGear ? H - 180 : H - 66;
  // heading (20) and a possible "and N more" line (20) come on top of the 24px rows
  const maxRows = Math.min(3, Math.floor((floor - y - 40) / 24));
  if (named.length && maxRows >= 1) {
    y += 20;
    g.font = `600 11px ${UI}`;
    g.fillStyle = rgba(accent, 0.9);
    g.fillText(big.length ? 'KEYSTONES AND ASCENDANCY' : 'NOTABLE PASSIVES', x0, y);
    g.font = `500 15px ${UI}`;
    g.fillStyle = '#e8e2d0';
    const lines: string[] = [];
    let line = '';
    let shown = 0;
    for (const name of named) {
      const next = line ? `${line} · ${name}` : name;
      if (g.measureText(next).width > W - 48 - x0 && line) {
        lines.push(line);
        if (lines.length >= maxRows) break;
        line = name;
      } else line = next;
      shown++;
    }
    if (lines.length < maxRows && line) lines.push(line);
    for (const text of lines) g.fillText(text, x0, (y += 24));
    if (named.length > shown) {
      g.fillStyle = 'rgba(200,205,225,.5)';
      g.font = `400 13px ${UI}`;
      g.fillText(`and ${named.length - shown} more`, x0, (y += 20));
    }
  }

  if (hasGear && cat) {
    const top = H - 150;
    g.font = `600 11px ${UI}`;
    g.fillStyle = rgba(accent, 0.9);
    g.fillText('EQUIPMENT', x0, top - 10);
    const arts = await Promise.all(worn.map((it) => loadImage(artUrl(cat.item(it.kind, it.id)?.i ?? ''), true)));
    worn.forEach((it, i) => {
      const x = x0 + i * 50;
      const unique = it.kind === 'unique';
      const tile = g.createLinearGradient(0, top, 0, top + 44);
      tile.addColorStop(0, unique ? 'rgba(175,96,37,.32)' : 'rgba(120,125,150,.16)');
      tile.addColorStop(1, 'rgba(8,9,14,.6)');
      g.fillStyle = tile;
      g.strokeStyle = unique ? 'rgba(212,140,70,.75)' : 'rgba(200,205,225,.25)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.roundRect(x, top, 44, 44, 7);
      g.fill();
      g.stroke();
      const art = arts[i];
      if (art) {
        const k = Math.min(38 / art.width, 38 / art.height);
        g.drawImage(art, x + 22 - (art.width * k) / 2, top + 22 - (art.height * k) / 2, art.width * k, art.height * k);
      }
    });
  }

  // signature
  g.font = `600 14px ${DISPLAY}`;
  g.fillStyle = 'rgba(244,236,216,.75)';
  g.fillText('PATHWEAVER', x0, H - 40);
  g.font = `400 12.5px ${UI}`;
  g.fillStyle = 'rgba(200,205,225,.45)';
  g.fillText(`${location.host} · Path of Exile 2 planner`, x0, H - 22);

  try {
    return await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  } catch {
    // a gem icon served without CORS taints the canvas; draw again without icons would be a
    // second pass, so report failure and let the caller say so
    return null;
  }
}
