import gsap from 'gsap';
import * as THREE from 'three';
import { type Atlas, loadAtlas, uvRect } from './atlas';
import { BLEND, COMMON_GLSL, shared } from './shared';

const VERT = /* glsl */ `
${COMMON_GLSL}
uniform vec4 uRect; // centre xy, half size, rotation
varying vec2 vP;
void main() {
  float c = cos(uRect.w), s = sin(uRect.w);
  vec2 p = position.xy;
  gl_Position = toClip(uRect.xy + vec2(p.x * c - p.y * s, p.x * s + p.y * c) * uRect.z);
  vP = p;
}
`;

const ART_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform sampler2D tA;
uniform sampler2D tB;
uniform vec4 uUvA;
uniform vec4 uUvB;
uniform vec3 uMix; // crossfade, A present, B present
uniform float uShade;
varying vec2 vP;
void main() {
  vec2 uv = vP * 0.5 + 0.5;
  float r = length(vP);
  // the incoming painting irises open from the centre
  float iris = smoothstep(uMix.x * 1.5 - 0.35, uMix.x * 1.5, r);
  vec4 a = texture2D(tA, mix(uUvA.xy, uUvA.zw, uv)) * uMix.y;
  vec4 b = texture2D(tB, mix(uUvB.xy, uUvB.zw, uv)) * uMix.z;
  vec4 c = mix(b, a, iris);
  float edge = exp(-pow((r - uMix.x * 1.5 + 0.1) * 9.0, 2.0)) * step(0.001, uMix.x) * step(uMix.x, 0.999);
  c.rgb *= mix(1.0, 0.36, uShade * smoothstep(1.05, 0.2, r));
  c.rgb += vec3(1.0, 0.85, 0.6) * edge * 0.6;
  float reveal = smoothstep(0.0, 1.5, uTime - uIntro);
  gl_FragColor = c * smoothstep(1.0, 0.94, r) * reveal;
}
`;

const SPRITE_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform sampler2D tMap;
uniform vec4 uUv;
uniform vec4 uColor;
varying vec2 vP;
void main() {
  vec4 c = texture2D(tMap, mix(uUv.xy, uUv.zw, vP * 0.5 + 0.5));
  float reveal = smoothstep(0.0, 1.5, uTime - uIntro);
  gl_FragColor = c * vec4(uColor.rgb, 1.0) * uColor.a * reveal;
}
`;

function quad() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

/** The central hub: ornate ring, the active-class marker and the class / ascendancy painting. */
export class HubLayer {
  readonly group = new THREE.Group();
  private art: THREE.ShaderMaterial;
  private marker: THREE.ShaderMaterial;
  private atlases = new Map<string, Promise<Atlas | null>>();
  private token = 0;

  constructor(ring: Atlas) {
    const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    blank.needsUpdate = true;

    this.art = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: ART_FRAG,
      uniforms: {
        ...shared,
        uRect: { value: new THREE.Vector4(0, 0, 1500, 0) },
        tA: { value: blank },
        tB: { value: blank },
        uUvA: { value: new THREE.Vector4(0, 0, 1, 1) },
        uUvB: { value: new THREE.Vector4(0, 0, 1, 1) },
        uMix: { value: new THREE.Vector3(0, 0, 0) },
        uShade: { value: 0 },
      },
      ...BLEND,
    });
    const artMesh = new THREE.Mesh(quad(), this.art);
    artMesh.renderOrder = 4;

    const sprite = (key: string, order: number, alpha: number) => {
      const m = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: SPRITE_FRAG,
        uniforms: {
          ...shared,
          uRect: { value: new THREE.Vector4(0, 0, 2000, 0) },
          tMap: { value: ring.tex },
          uUv: { value: new THREE.Vector4(...(uvRect(ring, key, 1) ?? [0, 0, 0, 0])) },
          uColor: { value: new THREE.Vector4(1, 1, 1, alpha) },
        },
        ...BLEND,
      });
      const mesh = new THREE.Mesh(quad(), m);
      mesh.renderOrder = order;
      this.group.add(mesh);
      return m;
    };

    this.group.add(artMesh);
    sprite('startNode:MainCircle', 5, 1);
    this.marker = sprite('startNode:MainCircleActive', 6, 0);
    for (const c of this.group.children) (c as THREE.Mesh).frustumCulled = false;
  }

  private atlasFor(className: string): Promise<Atlas | null> {
    const key = className.toLowerCase();
    if (!this.atlases.has(key)) this.atlases.set(key, loadAtlas(`background-${key}`).catch(() => null));
    return this.atlases.get(key)!;
  }

  /**
   * Show the painting for a class (artIndex 0) or one of its ascendancies, and swing the
   * gold marker round to that class's start socket.
   */
  async show(className: string | null, artIndex: number, startAngle: number | null, shade: boolean) {
    const token = ++this.token;
    const u = this.art.uniforms;
    gsap.to(u.uShade, { value: shade ? 1 : 0, duration: 0.8, ease: 'power2.out' });

    if (startAngle !== null) {
      const rect = this.marker.uniforms.uRect.value as THREE.Vector4;
      const target = startAngle + Math.PI / 2;
      // take the short way round
      let d = (target - rect.w) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      gsap.to(rect, { w: rect.w + d, duration: 1.1, ease: 'power3.inOut' });
      gsap.to(this.marker.uniforms.uColor.value, { w: 1, duration: 0.8 });
    } else {
      gsap.to(this.marker.uniforms.uColor.value, { w: 0, duration: 0.5 });
    }

    const atlas = className ? await this.atlasFor(className) : null;
    if (token !== this.token) return;
    const pfx = className ? `class${className}:Class` : '';
    const rect = atlas ? uvRect(atlas, `${pfx}${artIndex}`, 1) ?? uvRect(atlas, `${pfx}0`, 1) : null;

    // settle any running crossfade, then fade the new painting in as B
    gsap.killTweensOf(u.uMix.value);
    const mix = u.uMix.value as THREE.Vector3;
    if (mix.x > 0.5) {
      u.tA.value = u.tB.value;
      (u.uUvA.value as THREE.Vector4).copy(u.uUvB.value);
      mix.y = mix.z;
    }
    mix.x = 0;
    if (atlas && rect) {
      u.tB.value = atlas.tex;
      (u.uUvB.value as THREE.Vector4).set(...rect);
      mix.z = 1;
    } else {
      mix.z = 0;
    }
    gsap.to(mix, {
      x: 1,
      duration: 1.3,
      ease: 'power2.inOut',
      onComplete: () => {
        u.tA.value = u.tB.value;
        (u.uUvA.value as THREE.Vector4).copy(u.uUvB.value);
        mix.y = mix.z;
        mix.x = 0;
      },
    });
  }
}
