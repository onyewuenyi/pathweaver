import * as THREE from 'three';
import { BLEND, COMMON_GLSL, now, shared } from './shared';

const MAX = 2048;

const VERT = /* glsl */ `
${COMMON_GLSL}
attribute vec4 iMove; // origin xy, velocity xy (world units / s)
attribute vec4 iLife; // birth, lifetime, size (world), heat (0 gold .. 1 white, <0 red)
varying vec2 vLocal;
varying vec2 vFade;
void main() {
  float t = uTime - iLife.x;
  float k = t / iLife.y;
  bool alive = t >= 0.0 && k < 1.0;
  // exponential drag: fast burst that settles
  vec2 p = iMove.xy + iMove.zw * (1.0 - exp(-t * 3.2)) / 3.2;
  float size = max(iLife.z * (1.0 - k * 0.6), 1.4 / uZoom);
  gl_Position = alive ? toClip(p + position.xy * size) : vec4(2.0, 2.0, 2.0, 1.0);
  vLocal = position.xy;
  vFade = vec2((1.0 - k) * (1.0 - k), iLife.w);
}
`;

const FRAG = /* glsl */ `
varying vec2 vLocal;
varying vec2 vFade;
void main() {
  float d = dot(vLocal, vLocal);
  float core = exp(-d * 7.0);
  vec3 c = vFade.y < 0.0 ? vec3(1.0, 0.25, 0.15) : mix(vec3(1.0, 0.72, 0.3), vec3(1.0, 0.96, 0.86), vFade.y);
  gl_FragColor = vec4(c * core * vFade.x * 2.6, 0.0);
}
`;

/** Stateless GPU particles: the CPU only writes a spawn record, the shader does the motion. */
export class SparkLayer {
  readonly mesh: THREE.Mesh;
  private move = new Float32Array(MAX * 4);
  private life = new Float32Array(MAX * 4);
  private attrMove: THREE.InstancedBufferAttribute;
  private attrLife: THREE.InstancedBufferAttribute;
  private head = 0;
  private dirty = false;

  constructor() {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrMove = new THREE.InstancedBufferAttribute(this.move, 4);
    this.attrLife = new THREE.InstancedBufferAttribute(this.life, 4);
    this.attrMove.setUsage(THREE.DynamicDrawUsage);
    this.attrLife.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iMove', this.attrMove);
    geo.setAttribute('iLife', this.attrLife);
    geo.instanceCount = MAX;
    const material = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...shared }, ...BLEND });
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 40;
  }

  /** Radial burst at a world position. `heat` < 0 gives red embers. */
  burst(x: number, y: number, count: number, speed: number, size: number, heat: number, at = now()) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.9);
      const j = this.head * 4;
      this.move[j] = x + Math.cos(ang) * size * 2;
      this.move[j + 1] = y + Math.sin(ang) * size * 2;
      this.move[j + 2] = Math.cos(ang) * v;
      this.move[j + 3] = Math.sin(ang) * v;
      this.life[j] = at;
      this.life[j + 1] = 0.45 + Math.random() * 0.7;
      this.life[j + 2] = size * (0.6 + Math.random() * 0.8);
      this.life[j + 3] = heat < 0 ? -1 : Math.min(1, heat * Math.random() * 1.4);
      this.head = (this.head + 1) % MAX;
    }
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    this.attrMove.needsUpdate = true;
    this.attrLife.needsUpdate = true;
    this.dirty = false;
  }
}
