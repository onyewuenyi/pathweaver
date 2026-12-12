import * as THREE from 'three';
import type { TreeEdge, TreeModel } from '../data/model';
import { BLEND, COMMON_GLSL, FLAG_OFF, setFlag, shared } from './shared';

/** World units per second the "draw-in" front travels; shared with the CPU cascade timing. */
export const DRAW_SPEED = 2600;
export const drawDuration = (len: number) => Math.min(0.22, Math.max(0.07, len / DRAW_SPEED));

const VERT = /* glsl */ `
${COMMON_GLSL}
attribute vec4 aGeom;   // centre-line point (xy), unit normal (zw)
attribute vec4 aParam;  // side (-1/+1), along (0..1 from a to b), edge length, width scale
attribute vec4 aS1;     // alloc flag, preview flag, preview mode (1 add / 2 refund), dim flag
attribute vec4 aS2;     // flow base distance, flow direction (+1 a->b / -1 b->a), vis flag, unused

varying float vSide;
varying float vHalfPx;
varying vec4 vS1;
varying vec4 vFlow; // s01 (0..1 in flow direction), length, base distance, vis

const float EXT = 3.6;

void main() {
  float vis = flag(aS2.z, 0.45);
  float reveal = smoothstep(0.0, 0.9, uTime - uIntro - length(aGeom.xy) / 24000.0 * 1.7);
  float halfW = max(mix(3.1, 4.3, flag(aS1.x, 0.2)) * aParam.w, 0.5 / uZoom);
  vec2 world = aGeom.xy + aGeom.zw * aParam.x * halfW * EXT;
  gl_Position = vis * reveal > 0.001 ? toClip(world) : vec4(2.0, 2.0, 2.0, 1.0);
  vSide = aParam.x * EXT;
  vHalfPx = halfW * uZoom * uDpr;
  vS1 = aS1;
  vFlow = vec4(aS2.y > 0.0 ? aParam.y : 1.0 - aParam.y, aParam.z, aS2.x, vis * reveal);
}
`;

const FRAG = /* glsl */ `
${COMMON_GLSL}
varying float vSide;
varying float vHalfPx;
varying vec4 vS1;
varying vec4 vFlow;

const vec3 IDLE = vec3(0.52, 0.47, 0.4);
const vec3 GOLD = vec3(1.0, 0.72, 0.3);
const vec3 ICE = vec3(0.46, 0.76, 1.0);
const vec3 RED = vec3(1.0, 0.2, 0.14);

void main() {
  float d = abs(vSide);
  float aa = 1.0 / max(vHalfPx, 0.001);
  float core = 1.0 - smoothstep(1.0 - min(aa, 1.0), 1.0 + aa, d);
  float thin = clamp(vHalfPx / 0.9, 0.35, 1.0); // sub-pixel lines fade instead of aliasing
  float glow = exp(-d * d * 0.55);

  float s01 = vFlow.x;
  float len = vFlow.y;
  float sWorld = vFlow.z + s01 * len;

  // ----- allocation: the line draws in from its upstream node -----
  float tA = uTime - abs(vS1.x);
  float lit;
  float head = 0.0;
  if (vS1.x > 0.0) {
    float dur = clamp(len / ${DRAW_SPEED.toFixed(1)}, 0.07, 0.22);
    float front = tA / dur;
    lit = 1.0 - smoothstep(front - 0.1, front, s01);
    head = exp(-pow((s01 - front) * len / 34.0, 2.0)) * step(0.0, tA) * step(front, 1.25);
  } else {
    lit = 1.0 - smoothstep(0.0, 0.3, tA);
  }

  // energy flowing outward from the class start
  float x = fract(sWorld / 1500.0 - uTime * 0.26);
  float comet = pow(x, 6.0) * smoothstep(1.0, 0.965, x);
  float shimmer = 0.9 + 0.1 * sin(sWorld / 90.0 - uTime * 2.2);

  // idle lines get a faint bevel so they read as inlaid metal rather than flat strokes
  vec3 rgb = IDLE * (0.72 + 0.4 * (1.0 - d * d));
  float a = 0.7;
  vec3 light = vec3(0.0);

  vec3 goldCore = GOLD * (1.12 * shimmer + comet * 2.1) + vec3(1.0, 0.95, 0.8) * comet * 0.9;
  rgb = mix(rgb, goldCore, lit);
  a = mix(a, 1.0, lit);
  light += GOLD * glow * lit * (0.2 + comet * 0.5);
  light += vec3(1.0, 0.93, 0.75) * head * (glow * 1.6 + core * 2.2);

  float dim = flag(vS1.w, 0.3);
  rgb *= mix(1.0, 0.25, dim);
  light *= mix(1.0, 0.25, dim);
  a *= mix(1.0, 0.6, dim);

  // ----- hover preview -----
  float prev = flag(vS1.y, 0.18);
  if (prev > 0.0) {
    bool refund = vS1.z > 1.5;
    float march = fract(sWorld / 110.0 - uTime * (refund ? -1.1 : 1.5));
    float dash = 0.55 + 0.45 * smoothstep(0.0, 0.2, march) * smoothstep(0.75, 0.5, march);
    vec3 pc = refund ? RED * (1.25 + 0.35 * sin(uTime * 9.0)) : ICE * 1.7 * dash + vec3(0.9, 0.97, 1.0) * 0.25;
    // close in the line is wide enough to bloom into a white beam: hold it under the threshold
    float wide = smoothstep(1.1, 3.2, vHalfPx);
    pc *= mix(1.0, refund ? 0.78 : 0.6, wide);
    rgb = mix(rgb, pc, prev);
    a = mix(a, 1.0, prev);
    light += (refund ? RED : ICE) * glow * prev * 0.38 * mix(1.0, 0.45, wide);
  }

  float cov = a * core * thin;
  gl_FragColor = vec4(rgb * cov + light * (1.0 - cov * 0.7) * thin, cov) * vFlow.w;
}
`;

export class EdgeLayer {
  readonly mesh: THREE.Mesh;
  private s1: Float32Array;
  private s2: Float32Array;
  private attr1: THREE.BufferAttribute;
  private attr2: THREE.BufferAttribute;
  /** [first vertex, vertex count] per edge index; count 0 when the edge is not drawn. */
  private range: Uint32Array;
  private dirty1 = false;
  private dirty2 = false;

  constructor(model: TreeModel) {
    const geomArr: number[] = [];
    const paramArr: number[] = [];
    const index: number[] = [];
    this.range = new Uint32Array(model.edges.length * 2);

    for (const e of model.edges) {
      if (e.hidden) continue;
      const first = geomArr.length / 4;
      const a = model.nodes.get(e.a)!;
      const b = model.nodes.get(e.b)!;
      const push = (x: number, y: number, nx: number, ny: number, along: number) => {
        geomArr.push(x, y, nx, ny, x, y, nx, ny);
        paramArr.push(-1, along, e.length, e.scale, 1, along, e.length, e.scale);
      };
      let sections = 2;
      if (e.shape.type === 'arc') {
        const { cx, cy, r, a0, sweep } = e.shape;
        const step = 2 * Math.acos(Math.max(-1, 1 - 1.2 / Math.max(r, 2)));
        sections = Math.max(2, Math.ceil(Math.abs(sweep) / step) + 1);
        for (let i = 0; i < sections; i++) {
          const t = i / (sections - 1);
          const ang = a0 + sweep * t;
          const nx = Math.cos(ang);
          const ny = Math.sin(ang);
          push(cx + nx * r, cy + ny * r, nx, ny, t);
        }
      } else {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l = Math.hypot(dx, dy) || 1;
        push(a.x, a.y, -dy / l, dx / l, 0);
        push(b.x, b.y, -dy / l, dx / l, 1);
      }
      for (let i = 0; i < sections - 1; i++) {
        const v = first + i * 2;
        index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
      this.range[e.index * 2] = first;
      this.range[e.index * 2 + 1] = sections * 2;
    }

    const verts = geomArr.length / 4;
    this.s1 = new Float32Array(verts * 4);
    this.s2 = new Float32Array(verts * 4);
    for (let v = 0; v < verts; v++) {
      this.s1[v * 4] = FLAG_OFF;
      this.s1[v * 4 + 1] = FLAG_OFF;
      this.s1[v * 4 + 2] = 1;
      this.s1[v * 4 + 3] = FLAG_OFF;
      this.s2[v * 4 + 1] = 1;
      this.s2[v * 4 + 2] = FLAG_OFF;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
    geo.setAttribute('aGeom', new THREE.BufferAttribute(new Float32Array(geomArr), 4));
    geo.setAttribute('aParam', new THREE.BufferAttribute(new Float32Array(paramArr), 4));
    this.attr1 = new THREE.BufferAttribute(this.s1, 4);
    this.attr2 = new THREE.BufferAttribute(this.s2, 4);
    this.attr1.setUsage(THREE.DynamicDrawUsage);
    this.attr2.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aS1', this.attr1);
    geo.setAttribute('aS2', this.attr2);
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));

    const material = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...shared }, ...BLEND });
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  private writeFlag(arr: Float32Array, e: TreeEdge, comp: number, on: boolean, dur: number, at?: number): boolean {
    const first = this.range[e.index * 2];
    const count = this.range[e.index * 2 + 1];
    if (!count) return false;
    if (!setFlag(arr, first * 4 + comp, on, dur, at)) return false;
    const v = arr[first * 4 + comp];
    for (let i = 1; i < count; i++) arr[(first + i) * 4 + comp] = v;
    return true;
  }

  private writeValue(arr: Float32Array, e: TreeEdge, comp: number, value: number): boolean {
    const first = this.range[e.index * 2];
    const count = this.range[e.index * 2 + 1];
    if (!count || arr[first * 4 + comp] === value) return false;
    for (let i = 0; i < count; i++) arr[(first + i) * 4 + comp] = value;
    return true;
  }

  isAlloc(e: TreeEdge): boolean {
    return this.range[e.index * 2 + 1] > 0 && this.s1[this.range[e.index * 2] * 4] > 0;
  }

  setAlloc(e: TreeEdge, on: boolean, at?: number) {
    // Duration only matters for back-dating; the shader derives draw-in time from length.
    if (this.writeFlag(this.s1, e, 0, on, 0.0001, at)) this.dirty1 = true;
  }

  setPreview(e: TreeEdge, mode: 0 | 1 | 2) {
    if (mode && this.writeValue(this.s1, e, 2, mode)) this.dirty1 = true;
    if (this.writeFlag(this.s1, e, 1, mode !== 0, 0.18)) this.dirty1 = true;
  }

  setDim(e: TreeEdge, on: boolean) {
    if (this.writeFlag(this.s1, e, 3, on, 0.3)) this.dirty1 = true;
  }

  setVisible(e: TreeEdge, on: boolean) {
    if (this.writeFlag(this.s2, e, 2, on, 0.45)) this.dirty2 = true;
  }

  /** Distance from the build's root to the edge's upstream end, and which end that is. */
  setFlow(e: TreeEdge, base: number, fromA: boolean) {
    const c1 = this.writeValue(this.s2, e, 0, base);
    const c2 = this.writeValue(this.s2, e, 1, fromA ? 1 : -1);
    if (c1 || c2) this.dirty2 = true;
  }

  flush() {
    if (this.dirty1) this.attr1.needsUpdate = true;
    if (this.dirty2) this.attr2.needsUpdate = true;
    this.dirty1 = this.dirty2 = false;
  }
}
