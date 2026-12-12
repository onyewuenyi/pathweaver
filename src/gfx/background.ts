import * as THREE from 'three';
import { COMMON_GLSL, shared } from './shared';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
${COMMON_GLSL}
uniform vec3 uTintA;
uniform vec3 uTintB;
varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}

// A layer that sits "behind" the tree: it pans and zooms by a fraction of the camera.
vec2 layer(vec2 screen, float depth) {
  return screen / pow(uZoom * 12.0, depth) + uView.xy * depth * 0.06;
}

float stars(vec2 L, float cell, float density, float seed) {
  vec2 g = L / cell;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = hash(id + seed);
  if (h > density) return 0.0;
  vec2 o = (vec2(hash(id + seed + 1.3), hash(id + seed + 2.7)) - 0.5) * 0.7;
  float d = length(f - o) * cell;
  float size = 0.55 + 1.1 * hash(id + seed + 4.1);
  float tw = 0.6 + 0.4 * sin(uTime * (0.5 + 2.2 * hash(id + seed + 5.9)) + h * 40.0);
  return exp(-d * d / (size * size)) * tw * (0.35 + 0.65 * hash(id + seed + 8.2));
}

void main() {
  vec2 screen = (vUv - 0.5) * uRes * vec2(1.0, -1.0);
  vec2 world = uView.xy + screen / uZoom;

  vec2 q = layer(screen, 0.28) * 0.0012;
  float t = uTime * 0.011;
  vec2 warp = vec2(fbm(q + vec2(t, -t)), fbm(q + vec2(5.2 - t, 1.3 + t)));
  float n = fbm(q * 1.4 + warp * 1.7);
  float n2 = fbm(q * 0.62 - warp * 1.1 + 7.7);
  float lanes = smoothstep(0.22, 0.72, fbm(q * 2.4 + warp * 2.0 + 3.1));

  vec3 col = vec3(0.011, 0.013, 0.024);
  col += uTintA * pow(n, 2.7) * 0.62;
  col += uTintB * pow(n2, 3.0) * 0.42;
  col *= 0.5 + 0.5 * lanes;

  // light pooled under the tree so it reads against the void
  float dHub = length(world);
  col += mix(vec3(0.02, 0.026, 0.05), uTintA * 0.09, 0.5) * smoothstep(21000.0, 1500.0, dHub);
  col += uTintA * 0.05 * exp(-dHub * dHub / (3200.0 * 3200.0));

  float s = stars(layer(screen, 0.06), 46.0, 0.2, 1.0) * 0.55
          + stars(layer(screen, 0.14), 71.0, 0.22, 11.0) * 0.8
          + stars(layer(screen, 0.3), 113.0, 0.24, 23.0) * 1.15;
  col += vec3(0.78, 0.86, 1.0) * s * (0.55 + 0.45 * lanes);

  gl_FragColor = vec4(col, 1.0);
}
`;

export class Background {
  readonly mesh: THREE.Mesh;
  private a = new THREE.Color(0.1, 0.16, 0.4);
  private b = new THREE.Color(0.32, 0.1, 0.3);

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { ...shared, uTintA: { value: this.a }, uTintB: { value: this.b } },
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
  }

  /** Colours are tweened by the caller; these are the live uniform values. */
  get tints() {
    return { a: this.a, b: this.b };
  }
}
