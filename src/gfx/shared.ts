import * as THREE from 'three';

/** Uniforms shared by every layer. Time is in seconds and starts at 10 so "long ago" timestamps stay positive. */
export const shared = {
  /** camX, camY, 2*zoom/resX, 2*zoom/resY — clip = (world - cam) * (sx, -sy) */
  uView: { value: new THREE.Vector4(0, 0, 1, 1) },
  uTime: { value: 10 },
  /** CSS pixels per world unit. */
  uZoom: { value: 1 },
  uDpr: { value: 1 },
  /** Viewport in CSS pixels. */
  uRes: { value: new THREE.Vector2(1, 1) },
  /** Time the intro reveal began. */
  uIntro: { value: 10 },
};

export const now = () => shared.uTime.value;

/** Premultiplied-alpha blending: shaders can mix normal coverage and pure additive light in one pass. */
export const BLEND = {
  transparent: true,
  // world space is y-down, so the projection mirrors triangle winding: never cull
  side: THREE.DoubleSide,
  depthTest: false,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
} as const;

export const COMMON_GLSL = /* glsl */ `
uniform vec4 uView;
uniform float uTime;
uniform float uZoom;
uniform float uDpr;
uniform vec2 uRes;
uniform float uIntro;

// Animated boolean packed in one float: sign = target (on/off), magnitude = time the change began.
float flag(float v, float dur) {
  float p = clamp((uTime - abs(v)) / dur, 0.0, 1.0);
  p = p * p * (3.0 - 2.0 * p);
  return v > 0.0 ? p : 1.0 - p;
}

vec4 toClip(vec2 world) {
  return vec4((world - uView.xy) * uView.zw * vec2(1.0, -1.0), 0.0, 1.0);
}
`;

/** "Off since forever". */
export const FLAG_OFF = -0.001;
export const FLAG_ON = 0.001;

/**
 * Flip an animated flag. If it is mid-transition the start time is back-dated so the
 * visual value continues from where it is rather than snapping.
 * @returns true when the value changed.
 */
export function setFlag(arr: Float32Array, i: number, on: boolean, dur: number, at = now()): boolean {
  const v = arr[i];
  if (v > 0 === on) return false;
  let start = at;
  const t = now();
  if (at <= t) {
    const p = Math.min(1, Math.max(0, (t - Math.abs(v)) / dur));
    start = t - (1 - p) * dur;
  }
  arr[i] = on ? Math.max(start, FLAG_ON) : -Math.max(start, FLAG_ON);
  return true;
}
