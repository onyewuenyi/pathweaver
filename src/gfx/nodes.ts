import * as THREE from 'three';
import type { FrameType, TreeModel, TreeNode } from '../data/model';
import { type Atlas, uvRect } from './atlas';
import { BLEND, COMMON_GLSL, FLAG_OFF, setFlag, shared } from './shared';

/** Order defines the row in the uFrames uniform table (3 rects per type: idle, can-allocate, allocated). */
const FRAME_ORDER: FrameType[] = [
  'normal', 'notable', 'keystone', 'jewel', 'ascNormal', 'ascNotable', 'ascMulti', 'ascStart', 'oracleNormal', 'oracleNotable', 'classStart',
];

const FRAME_KEYS: Record<FrameType, [string, string, string] | null> = {
  normal: ['PSSkillFrame', 'PSSkillFrameHighlighted', 'PSSkillFrameActive'],
  notable: ['NotableFrameUnallocated', 'NotableFrameCanAllocate', 'NotableFrameAllocated'],
  keystone: ['KeystoneFrameUnallocated', 'KeystoneFrameCanAllocate', 'KeystoneFrameAllocated'],
  jewel: ['JewelFrameUnallocated', 'JewelFrameCanAllocate', 'JewelFrameAllocated'],
  ascNormal: ['AscendancyFrameNormalUnallocated', 'AscendancyFrameNormalCanAllocate', 'AscendancyFrameNormalAllocated'],
  ascNotable: ['AscendancyFrameNotableUnallocated', 'AscendancyFrameNotableCanAllocate', 'AscendancyFrameNotableAllocated'],
  ascMulti: ['AscendancyFrameMultichoiceUnallocated', 'AscendancyFrameMultichoiceCanAllocate', 'AscendancyFrameMultichoiceAllocated'],
  ascStart: ['AscendancyStartNode', 'AscendancyStartNode', 'AscendancyStartNode'],
  oracleNormal: ['OracleFrameUnallocated', 'OracleFrameCanAllocate', 'OracleFrameAllocated'],
  oracleNotable: ['OracleFrameNotableUnallocated', 'OracleFrameNotableCanAllocate', 'OracleFrameNotableAllocated'],
  classStart: null,
};

/** Icon radius as a fraction of the frame radius. */
const ICON_RATIO: Record<FrameType, number> = {
  normal: 0.7,
  notable: 0.68,
  keystone: 0.66,
  jewel: 0.6,
  ascNormal: 0.6,
  ascNotable: 0.62,
  ascMulti: 0.62,
  ascStart: 0.6,
  oracleNormal: 0.7,
  oracleNotable: 0.68,
  classStart: 0.6,
};

const KIND_CODE = { normal: 0, notable: 1, keystone: 2, jewel: 3, classStart: 4, ascStart: 5, mastery: 0 } as const;

export type NodeFlag = 'alloc' | 'hover' | 'path' | 'refund' | 'reach' | 'dim' | 'vis' | 'match';
const FLAG_SLOT: Record<NodeFlag, [0 | 1, number, number]> = {
  // [buffer, component, duration]
  alloc: [0, 0, 0.35],
  hover: [0, 1, 0.16],
  path: [0, 2, 0.2],
  refund: [0, 3, 0.2],
  reach: [1, 0, 0.4],
  dim: [1, 1, 0.3],
  vis: [1, 2, 0.45],
  match: [1, 3, 0.3],
};

const VERT = /* glsl */ `
${COMMON_GLSL}
attribute vec4 iPos;   // x, y, frame radius, icon ratio
attribute vec4 iIcon;  // uv rect in the skills atlas (zero = none)
attribute vec4 iMeta;  // frame type, kind, seed, reveal delay
attribute vec4 iA;     // alloc, hover, path, refund
attribute vec4 iB;     // reach, dim, vis, match

varying vec2 vLocal;
varying vec4 vIcon;
varying vec4 vMeta;
varying vec4 vF1;
varying vec4 vF2;
varying vec4 vX; // signed seconds since alloc flip, frame radius in device px, icon ratio, reveal age

const float MARGIN = 2.7;

void main() {
  float alloc = flag(iA.x, 0.35);
  float hover = flag(iA.y, 0.16);
  float path = flag(iA.z, 0.2);
  float refund = flag(iA.w, 0.2);
  float reach = flag(iB.x, 0.4);
  float dim = flag(iB.y, 0.3);
  float vis = flag(iB.z, 0.45);
  float match = flag(iB.w, 0.3);

  float revealAge = uTime - uIntro - iMeta.w;
  float reveal = smoothstep(0.0, 0.7, revealAge);
  float show = vis * reveal;

  float px = iPos.z * uZoom; // frame radius in CSS px
  float kind = iMeta.y;
  float minPx = kind < 0.5 ? 1.5 : (kind < 1.5 ? 2.6 : (kind < 2.5 ? 4.0 : 2.8));
  float grow = max(1.0, minPx / max(px, 1e-4));

  // A flip can be scheduled slightly in the future (cascades); until then nothing should react.
  float tA = uTime - abs(iA.x);
  bool begun = tA >= 0.0;
  float pop = iA.x > 0.0 && begun ? exp(-tA * 6.0) * sin(min(tA * 13.0, 3.14159)) * 0.26 : 0.0;
  float s = grow * (1.0 + 0.14 * hover + pop) * mix(0.5, 1.0, reveal) * mix(0.75, 1.0, vis);

  vec2 world = iPos.xy + position.xy * iPos.z * MARGIN * s;
  gl_Position = show > 0.001 ? toClip(world) : vec4(2.0, 2.0, 2.0, 1.0);

  vLocal = position.xy * MARGIN;
  vIcon = iIcon;
  vMeta = iMeta;
  vF1 = vec4(alloc, hover, path, refund);
  vF2 = vec4(reach, dim, show, match);
  vX = vec4(!begun ? 99.0 : (iA.x > 0.0 ? tA : -tA), px * s * uDpr, iPos.w, revealAge);
}
`;

const FRAG = /* glsl */ `
${COMMON_GLSL}
uniform sampler2D tSkills;
uniform sampler2D tSkillsOff;
uniform sampler2D tFrames;
uniform vec4 uFrames[33];
uniform vec3 uAccent;

varying vec2 vLocal;
varying vec4 vIcon;
varying vec4 vMeta;
varying vec4 vF1;
varying vec4 vF2;
varying vec4 vX;

const float MARGIN = 2.7;
const vec3 GOLD = vec3(1.0, 0.76, 0.36);
const vec3 ICE = vec3(0.46, 0.76, 1.0);
const vec3 RED = vec3(1.0, 0.2, 0.14);

void main() {
  float r = length(vLocal);
  float alloc = vF1.x, hover = vF1.y, path = vF1.z, refund = vF1.w;
  float reach = vF2.x, dim = vF2.y, show = vF2.z, match = vF2.w;
  float kind = vMeta.y;
  float seed = vMeta.z;
  float pxR = vX.y;
  float aa = 1.0 / max(pxR, 0.5);
  float tA = vX.x;

  // ---------------- detailed art ----------------
  vec4 art = vec4(0.0);
  float lod = smoothstep(4.5, 9.5, pxR);
  bool isStart = kind > 3.5 && kind < 4.5;
  if (lod > 0.0 && r < 1.45 && !isStart) {
    float ir = vX.z;
    if (vIcon.z > 0.0) {
      vec2 iuv = clamp(vLocal / ir * 0.5 + 0.5, 0.0, 1.0);
      vec2 uv = mix(vIcon.xy, vIcon.zw, iuv);
      float mask = 1.0 - smoothstep(ir - aa * 1.5, ir, r);
      float lit = clamp(alloc + hover * 0.75 + path * 0.6, 0.0, 1.0);
      vec4 off = texture2D(tSkillsOff, uv);
      vec4 on = texture2D(tSkills, uv);
      art = mix(off * vec4(vec3(0.82), 1.0), on * vec4(vec3(1.08), 1.0), lit) * mask;
    }
    vec2 fuv = vLocal * 0.5 + 0.5;
    if (fuv.x >= 0.0 && fuv.x <= 1.0 && fuv.y >= 0.0 && fuv.y <= 1.0) {
      int base = int(vMeta.x + 0.5) * 3;
      vec4 r0 = uFrames[base];
      vec4 r1 = uFrames[base + 1];
      vec4 r2 = uFrames[base + 2];
      vec4 f0 = texture2D(tFrames, mix(r0.xy, r0.zw, fuv));
      vec4 f1 = texture2D(tFrames, mix(r1.xy, r1.zw, fuv));
      vec4 f2 = texture2D(tFrames, mix(r2.xy, r2.zw, fuv));
      float can = clamp(max(reach * 0.8, max(path, hover)), 0.0, 1.0);
      vec4 f = mix(mix(f0, f1, can), f2, alloc);
      // frame art carries a soft shadow that would otherwise be cut off square at the quad edge
      f *= smoothstep(1.0, 0.9, max(abs(vLocal.x), abs(vLocal.y))) * smoothstep(1.22, 1.02, r);
      f.rgb *= 1.0 + alloc * 0.25;
      art = f + art * (1.0 - f.a);
    }
  }

  // ---------------- constellation dot (far zoom) ----------------
  float dotR = kind < 0.5 ? 0.66 : (kind < 1.5 ? 0.8 : 0.88);
  float disc = 1.0 - smoothstep(dotR - min(aa, 0.5) * 1.2, dotR + min(aa, 0.5) * 0.6, r);
  vec3 dc = kind < 0.5 ? vec3(0.27, 0.3, 0.43)
          : kind < 1.5 ? vec3(0.86, 0.74, 0.5)
          : kind < 2.5 ? vec3(1.05, 0.86, 0.52)
          : kind < 3.5 ? vec3(0.4, 0.8, 0.9)
          : vec3(0.78, 0.66, 0.9);
  // notables and keystones read as ringed stars from afar
  if (kind > 0.5 && kind < 2.5) dc *= 0.55 + 0.75 * smoothstep(dotR * 0.35, dotR * 0.75, r);
  dc = mix(dc, GOLD * 2.3, alloc);
  dc = mix(dc, ICE * 1.8, path);
  dc = mix(dc, RED * 1.8, refund);
  vec4 dotc = vec4(dc, 1.0) * disc;
  vec4 col = isStart ? vec4(0.0) : mix(dotc, art, lod);

  // ---------------- light ----------------
  float fall = exp(-r * r * 1.15);
  float rim = exp(-pow((r - 1.0) * 4.2, 2.0));
  float breathe = 0.86 + 0.14 * sin(uTime * 1.6 + seed * 6.2831);
  vec3 add = vec3(0.0);
  add += GOLD * alloc * (0.5 * fall + 0.3 * rim) * breathe * 1.25;
  add += GOLD * 0.55 * reach * (1.0 - alloc) * rim * (0.3 + 0.22 * sin(uTime * 2.3 + seed * 6.2831));

  // keystones: slow rotating rays
  if (kind > 1.5 && kind < 2.5) {
    float ang = atan(vLocal.y, vLocal.x);
    float rays = pow(abs(sin(ang * 4.0 + uTime * 0.22)), 14.0) * exp(-max(r - 1.0, 0.0) * 2.0) * step(0.95, r);
    add += GOLD * rays * (0.12 + alloc * 0.95);
  }

  // class start: a small sun
  if (isStart) {
    float core = exp(-r * r * 22.0);
    float ring = exp(-pow((r - 0.5) * 11.0, 2.0));
    float ang = atan(vLocal.y, vLocal.x);
    float rays = pow(abs(sin(ang * 6.0 - uTime * 0.35)), 12.0) * exp(-r * 2.6);
    add += mix(GOLD, uAccent, 0.45) * (core * 2.2 + ring * 0.9 + rays * 0.55 + exp(-r * r * 3.0) * 0.3) * breathe;
  }

  // ignite: flash + expanding shock ring
  if (tA > 0.0 && tA < 0.95) {
    float k = tA / 0.95;
    float R = 1.0 + (MARGIN - 1.3) * (1.0 - pow(1.0 - k, 3.0));
    float ring = exp(-pow((r - R) * 5.5, 2.0)) * pow(1.0 - k, 2.0);
    float flash = exp(-tA * 6.5) * exp(-r * r * 0.8);
    add += vec3(1.0, 0.9, 0.68) * (ring * 1.7 + flash * 3.4);
  }
  // refund: embers collapsing inward
  if (tA < 0.0 && tA > -0.55) {
    float k = -tA / 0.55;
    float R = mix(1.9, 0.85, k * k);
    float ring = exp(-pow((r - R) * 5.0, 2.0)) * (1.0 - k);
    add += RED * ring * 1.5;
  }

  add *= mix(1.0, 0.2, dim);
  col.rgb *= mix(1.0, 0.24, dim);

  // close in, a lit node covers enough of the screen to wash its own art out (and to bloom into
  // a white disc), so the light pulls back to a rim and the icon stays readable
  float near = smoothstep(9.0, 30.0, pxR);
  float fill = mix(1.0, 0.16, near);
  float edge = mix(1.0, 0.74, near);

  // interaction light is never dimmed
  add += ICE * path * (0.45 * fall * fill + 0.75 * rim * edge) * (0.78 + 0.22 * sin(uTime * 6.0 + seed * 40.0));
  add += vec3(1.0, 0.95, 0.86) * hover * (0.3 * fall * fill + 0.55 * rim * edge);
  add += RED * refund * (0.55 * fall * fill + 0.8 * rim * edge) * (0.72 + 0.28 * sin(uTime * 9.0));

  // search beacon
  float ph = fract(uTime * 0.65 + seed);
  float beacon = exp(-pow((r - mix(1.0, MARGIN - 0.25, ph)) * 4.5, 2.0)) * (1.0 - ph);
  add += vec3(0.55, 0.95, 1.0) * match * (beacon * mix(1.5, 0.42, near) + rim * mix(0.7, 0.5, near) + fall * mix(0.25, 0.03, near));

  // intro: each node flares as the reveal wave passes
  add += vec3(0.7, 0.82, 1.0) * exp(-max(vX.w, 0.0) * 3.2) * step(0.0, vX.w) * fall * 0.9;

  add *= smoothstep(MARGIN, MARGIN - 0.6, r);

  vec4 outc = vec4(col.rgb + add * (1.0 - col.a * 0.82), col.a);
  gl_FragColor = outc * show;
}
`;

export class NodeLayer {
  readonly mesh: THREE.Mesh;
  private a: Float32Array;
  private b: Float32Array;
  private icon: Float32Array;
  private attrA: THREE.InstancedBufferAttribute;
  private attrB: THREE.InstancedBufferAttribute;
  private attrIcon: THREE.InstancedBufferAttribute;
  private material: THREE.ShaderMaterial;
  private dirtyA = false;
  private dirtyB = false;

  constructor(model: TreeModel, private skills: Atlas, skillsOff: Atlas, frames: Atlas) {
    const list = model.nodeList.filter((n) => n.kind !== 'mastery');
    const count = model.nodeList.length; // slots are node.index; mastery slots stay invisible
    const pos = new Float32Array(count * 4);
    const meta = new Float32Array(count * 4);
    this.icon = new Float32Array(count * 4);
    this.a = new Float32Array(count * 4).fill(FLAG_OFF);
    this.b = new Float32Array(count * 4).fill(FLAG_OFF);

    let maxDist = 1;
    for (const n of list) maxDist = Math.max(maxDist, Math.hypot(n.x, n.y));
    for (const n of list) {
      const i = n.index * 4;
      pos[i] = n.x;
      pos[i + 1] = n.y;
      pos[i + 2] = n.radius;
      pos[i + 3] = ICON_RATIO[n.frame];
      meta[i] = FRAME_ORDER.indexOf(n.frame);
      meta[i + 1] = KIND_CODE[n.kind];
      meta[i + 2] = ((n.id * 2654435761) >>> 0) / 4294967296;
      meta[i + 3] = n.ascendancy ? 0 : (Math.hypot(n.x, n.y) / maxDist) * 1.7;
      this.writeIcon(n, n.icon);
    }

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 4));
    geo.setAttribute('iMeta', new THREE.InstancedBufferAttribute(meta, 4));
    this.attrIcon = new THREE.InstancedBufferAttribute(this.icon, 4);
    this.attrA = new THREE.InstancedBufferAttribute(this.a, 4);
    this.attrB = new THREE.InstancedBufferAttribute(this.b, 4);
    this.attrA.setUsage(THREE.DynamicDrawUsage);
    this.attrB.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iIcon', this.attrIcon);
    geo.setAttribute('iA', this.attrA);
    geo.setAttribute('iB', this.attrB);
    geo.instanceCount = count;

    const frameRects: THREE.Vector4[] = [];
    for (const type of FRAME_ORDER) {
      const keys = FRAME_KEYS[type];
      for (let s = 0; s < 3; s++) {
        const rect = keys ? uvRect(frames, `frame:${keys[s]}`) : null;
        frameRects.push(rect ? new THREE.Vector4(...rect) : new THREE.Vector4());
      }
    }

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        ...shared,
        tSkills: { value: skills.tex },
        tSkillsOff: { value: skillsOff.tex },
        tFrames: { value: frames.tex },
        uFrames: { value: frameRects },
        uAccent: { value: new THREE.Color(1, 0.8, 0.4) },
      },
      ...BLEND,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 30;
  }

  setAccent(c: THREE.Color) {
    (this.material.uniforms.uAccent.value as THREE.Color).copy(c);
  }

  private writeIcon(n: TreeNode, icon: string) {
    const prefer = n.kind === 'keystone' ? 'keystone' : n.kind === 'notable' ? 'notable' : 'normal';
    let rect: [number, number, number, number] | null = null;
    if (icon) {
      for (const p of [prefer, 'notable', 'normal', 'keystone']) {
        rect = uvRect(this.skills, `${p}Active:${icon}`, 1);
        if (rect) break;
      }
    }
    const i = n.index * 4;
    this.icon[i] = rect?.[0] ?? 0;
    this.icon[i + 1] = rect?.[1] ?? 0;
    this.icon[i + 2] = rect?.[2] ?? 0;
    this.icon[i + 3] = rect?.[3] ?? 0;
  }

  /** Swap a node's icon (class overrides, attribute choice). */
  setIcon(n: TreeNode, icon: string) {
    this.writeIcon(n, icon);
    this.attrIcon.needsUpdate = true;
  }

  set(flag: NodeFlag, n: TreeNode, on: boolean, at?: number) {
    const [buf, comp, dur] = FLAG_SLOT[flag];
    const arr = buf === 0 ? this.a : this.b;
    if (setFlag(arr, n.index * 4 + comp, on, dur, at)) {
      if (buf === 0) this.dirtyA = true;
      else this.dirtyB = true;
    }
  }

  get(flag: NodeFlag, n: TreeNode): boolean {
    const [buf, comp] = FLAG_SLOT[flag];
    return (buf === 0 ? this.a : this.b)[n.index * 4 + comp] > 0;
  }

  flush() {
    if (this.dirtyA) this.attrA.needsUpdate = true;
    if (this.dirtyB) this.attrB.needsUpdate = true;
    this.dirtyA = this.dirtyB = false;
  }
}
