import * as THREE from 'three';
import type { TreeModel } from '../data/model';
import { type Atlas, uvRect } from './atlas';
import { BLEND, COMMON_GLSL, FLAG_OFF, setFlag, shared } from './shared';

const VERT = /* glsl */ `
${COMMON_GLSL}
attribute vec4 iPos; // x, y, half size, seed
attribute vec4 iUv;
attribute vec2 iLit; // lit flag, dim flag
varying vec2 vUv;
varying vec2 vP;
varying vec3 vState;
void main() {
  vP = position.xy;
  float reveal = smoothstep(0.0, 1.2, uTime - uIntro - length(iPos.xy) / 24000.0 * 1.7 - 0.25);
  float lit = flag(iLit.x, 0.8);
  vec2 world = iPos.xy + position.xy * iPos.z * (1.0 + lit * 0.06);
  gl_Position = iUv.z > 0.0 && iPos.z * uZoom > 3.0 ? toClip(world) : vec4(2.0, 2.0, 2.0, 1.0);
  vUv = mix(iUv.xy, iUv.zw, position.xy * 0.5 + 0.5);
  vState = vec3(lit, reveal * smoothstep(3.0, 9.0, iPos.z * uZoom), flag(iLit.y, 0.3));
}
`;

const FRAG = /* glsl */ `
${COMMON_GLSL}
uniform sampler2D tOn;
uniform sampler2D tOff;
varying vec2 vUv;
varying vec2 vP;
varying vec3 vState;
void main() {
  vec4 off = texture2D(tOff, vUv);
  vec4 on = texture2D(tOn, vUv);
  float lit = vState.x;
  float pulse = 0.88 + 0.12 * sin(uTime * 1.3 + vUv.x * 40.0);
  // The lit art is a full-bleed burst: keep it well under the bloom threshold so it reads as
  // a glow behind the cluster instead of washing out the nodes and labels sitting on top of it.
  vec4 c = mix(off * 0.42, on * (0.56 * pulse), lit);
  c.a *= mix(1.0, 0.7, lit); // lit sigils lean additive
  c *= smoothstep(1.0, 0.82, length(vP));
  gl_FragColor = c * vState.y * mix(1.0, 0.3, vState.z);
}
`;

/** Mastery sigils that sit behind each cluster and light up once the cluster is touched. */
export class DecalLayer {
  readonly mesh: THREE.Mesh;
  private lit: Float32Array;
  private attr: THREE.InstancedBufferAttribute;
  private dirty = false;

  constructor(private model: TreeModel, on: Atlas, off: Atlas) {
    const n = model.masteries.length;
    const pos = new Float32Array(n * 4);
    const uv = new Float32Array(n * 4);
    this.lit = new Float32Array(n * 2).fill(FLAG_OFF);
    model.masteries.forEach((m, i) => {
      const key = `masteryEffectActive:${m.node.masteryArt}`;
      const f = on.frames.get(key);
      const rect = uvRect(on, key, 1);
      pos.set([m.node.x, m.node.y, f ? Math.max(f.w, f.h) : 0, (i * 0.618) % 1], i * 4);
      if (rect) uv.set(rect, i * 4);
    });
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 4));
    geo.setAttribute('iUv', new THREE.InstancedBufferAttribute(uv, 4));
    this.attr = new THREE.InstancedBufferAttribute(this.lit, 2);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iLit', this.attr);
    geo.instanceCount = n;
    const material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { ...shared, tOn: { value: on.tex }, tOff: { value: off.tex } },
      ...BLEND,
    });
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }

  /** Light every sigil whose cluster has an allocated node. */
  sync(allocated: Set<number>, dim: boolean) {
    this.model.masteries.forEach((m, i) => {
      const on = m.members.some((id) => allocated.has(id));
      if (setFlag(this.lit, i * 2, on, 0.8)) this.dirty = true;
      if (setFlag(this.lit, i * 2 + 1, dim, 0.3)) this.dirty = true;
    });
    if (this.dirty) this.attr.needsUpdate = true;
    this.dirty = false;
  }
}
