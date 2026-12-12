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
uniform sampler2D uAether;
uniform float uAetherMix;
varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// A layer that sits "behind" the tree: it pans and zooms by a fraction of the camera.
vec2 layer(vec2 screen, float depth) {
  return screen / pow(uZoom * 12.0, depth) + uView.xy * depth * 0.06;
}

// Still points of light, sparse and small: texture for the dark, never a subject.
float stars(vec2 L, float cell, float density, float seed) {
  vec2 g = L / cell;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = hash(id + seed);
  if (h > density) return 0.0;
  vec2 o = (vec2(hash(id + seed + 1.3), hash(id + seed + 2.7)) - 0.5) * 0.7;
  float d = length(f - o) * cell;
  float size = 0.5 + 0.6 * hash(id + seed + 4.1);
  return exp(-d * d / (size * size)) * (0.3 + 0.7 * hash(id + seed + 8.2));
}

// The tree's outer edge, in world units.
const float TREE_R = 13500.0;

void main() {
  vec2 screen = (vUv - 0.5) * uRes * vec2(1.0, -1.0);
  vec2 world = uView.xy + screen / uZoom;
  float dHub = length(world);

  // ink: a cool near-black, lit where the tree stands so it sits on a stage
  vec3 col = vec3(0.018, 0.02, 0.03);
  float pool = 1.0 - smoothstep(0.0, TREE_R * 1.5, dHub);
  float pool2 = pool * pool;
  col += vec3(0.05, 0.055, 0.075) * pool2;
  // the class colour as a warmth under the tree, strongest at the hub, never as clouds
  vec3 tint = normalize(uTintA + 1e-3) * 0.6 + 0.4 * normalize(uTintB + 1e-3);
  col += tint * (0.05 * pool2 + 0.07 * pool2 * pool2);

  // a hairline rim just outside the tree's edge: a chart drawn on dark paper
  float px = 1.0 / uZoom;
  float rim = exp(-pow((dHub - TREE_R * 1.05) / max(px * 1.2, 6.0), 2.0)) * 0.05;
  col += mix(vec3(0.62, 0.66, 0.82), tint, 0.35) * rim * smoothstep(0.004, 0.02, uZoom);

  // still stars at three depths, a little brighter away from the tree
  float s = stars(layer(screen, 0.05), 46.0, 0.2, 1.0) * 0.55
          + stars(layer(screen, 0.14), 78.0, 0.18, 11.0) * 0.8
          + stars(layer(screen, 0.3), 128.0, 0.16, 23.0) * 1.2;
  col += vec3(0.8, 0.86, 1.0) * s * (0.5 + 0.5 * (1.0 - pool2));

  // light from above, so the page has a top and a bottom
  col *= 0.78 + 0.44 * vUv.y;

  // vignette: the eye goes to the middle, where the work is
  vec2 v = vUv - 0.5;
  v.x *= uRes.x / max(uRes.y, 1.0);
  float vig = smoothstep(1.05, 0.18, length(v * vec2(0.8, 1.0)));
  col *= mix(0.3, 1.0, vig);

  // fine film grain: texture for the dark, and it keeps gradients from banding
  col += (hash(gl_FragCoord.xy) - 0.5) * (2.4 / 255.0);

  // the WebGPU layer, if anything still hands one over
  if (uAetherMix > 0.0) {
    vec3 a = texture2D(uAether, vec2(vUv.x, 1.0 - vUv.y)).rgb;
    col = mix(col, a * a, uAetherMix);
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export class Background {
  readonly mesh: THREE.Mesh;
  private a = new THREE.Color(0.1, 0.16, 0.4);
  private b = new THREE.Color(0.32, 0.1, 0.3);
  private aether = { value: null as THREE.Texture | null };
  private aetherMix = { value: 0 };

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { ...shared, uTintA: { value: this.a }, uTintB: { value: this.b }, uAether: this.aether, uAetherMix: this.aetherMix },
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

  /**
   * Hand over to the WebGPU background: `picture` is its canvas as a texture, `mix` how far (0 to 1)
   * it has taken over from the mist painted here.
   */
  setAether(picture: THREE.Texture | null, mix: number) {
    this.aether.value = picture;
    this.aetherMix.value = picture ? mix : 0;
  }
}
