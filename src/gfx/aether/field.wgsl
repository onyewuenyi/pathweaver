// The picture itself: drifting mist in the class's two colours, cut by dark lanes and threaded
// with bright currents. The threads are what react: they flare under the pointer, when a ring
// from newly spent points passes, with the slow pulse sent out from the tree's centre, and
// wherever light has been poured into the flow.

import { Frame, layer, layerScale } from "./common.wgsl";
import { fbmSimplex2d, fbmSimplex3d } from "@vgpu/wgsl-std/noise/simplex";

@group(0) @binding(0) var<uniform> view: Frame;
@group(0) @binding(1) var state: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<storage, read> bursts: array<vec4f, 8>;

// the mist is two sheets at different distances, so they slide over each other as the view moves
const DEPTH = 0.28;
const FAR = 0.13;

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let res = view.res.xy;
  let zoom = view.cam.z;
  let time = view.cam.w;
  let t = view.res.z;
  let energy = view.tintA.w;
  let surge = view.tintB.w;
  let screen = (uv - 0.5) * res;
  let world = view.cam.xy + screen / zoom;
  let flow = textureSampleLevel(state, samp, uv, 0.0);

  // the mist leans the way the flow is running, and settles back as the flow dies down
  let lean = flow.xy * 0.2 / layerScale(zoom, DEPTH);
  let q = (layer(screen, view.cam.xy, zoom, DEPTH) - lean) * 0.0012;

  let warp = vec2f(
    fbmSimplex3d(vec3f(q * 0.85, t), 3, 2.1, 0.5),
    fbmSimplex3d(vec3f(q * 0.85 + vec2f(5.2, 1.3), t * 1.1 + 3.0), 3, 2.1, 0.5),
  );
  let p = q + warp * 0.62 + vec2f(t * 0.34, -t * 0.21);
  let body = saturate(0.5 + 0.95 * fbmSimplex3d(vec3f(p * 1.35, t * 0.8), 5, 2.03, 0.52));
  let behind = layer(screen, view.cam.xy, zoom, FAR) * 0.0012 + vec2f(t * 0.2, -t * 0.12);
  let far = saturate(0.5 + 0.95 * fbmSimplex2d(behind * 0.62 - warp * 0.5 + vec2f(7.7, 2.1), 4, 2.07, 0.5));
  let lanes = smoothstep(-0.3, 0.32, fbmSimplex2d(p * 2.3 + warp * 1.4 + vec2f(3.1, 9.4), 4, 2.11, 0.55));

  // currents: the thin lines where a second field crosses zero, kept to where the mist is thick
  let vein = fbmSimplex3d(vec3f(p * 2.1 + warp * 0.9 + vec2f(11.0, 4.0), t * 1.7), 3, 2.2, 0.5);
  let run = 0.6 + 0.4 * sin(far * 21.0 - time * 0.22);
  let thread = pow(1.0 - min(abs(vein) * 2.4, 1.0), 7.0) * smoothstep(0.3, 0.72, body) * run;

  let vivid = 0.92 + 0.36 * energy + 0.18 * surge;
  var col = vec3f(0.011, 0.013, 0.024);
  col += view.tintA.rgb * pow(body, 2.5) * 0.64 * vivid;
  col += view.tintB.rgb * pow(far, 2.9) * 0.46 * vivid;
  col *= 0.42 + 0.58 * lanes;

  // the pointer carries a faint, wide light
  let off = screen - view.lantern.xy;
  let lamp = exp(-dot(off, off) / (320.0 * 320.0)) * view.lantern.z;

  // a ring runs out from each place points were spent (or refunded)
  var ring = 0.0;
  var loss = 0.0;
  for (var i = 0; i < 8; i++) {
    let b = bursts[i];
    let age = time - b.z;
    if (b.w == 0.0 || age < 0.0 || age > 6.5) {
      continue;
    }
    let reach = (30.0 + 520.0 * (1.0 - exp(-age * 0.55))) * (0.55 + 0.45 * abs(b.w));
    let width = 34.0 + 42.0 * age;
    let d = (length(world - b.xy) * zoom - reach) / width;
    let wave = exp(-d * d) * exp(-age * 0.62) * smoothstep(0.0, 0.5, age) * abs(b.w);
    ring += max(sign(b.w), 0.0) * wave;
    loss += max(-sign(b.w), 0.0) * wave;
  }

  // and a slow one keeps leaving the centre of the tree, stronger the more of it is alive
  let beat = pow(0.5 + 0.5 * sin(length(world) / 1500.0 - time * 0.18), 6.0) * (0.25 + 0.75 * energy);

  let spark = mix(view.tintA.rgb * 2.2, view.accent.rgb, 0.55);
  let live = 0.2 + 0.17 * energy + 0.28 * surge + 0.2 * lamp + 0.85 * ring + 0.32 * beat + 0.9 * flow.z;
  col += spark * thread * live * 0.5;
  col += view.accent.rgb * (flow.z * 0.14 + ring * 0.03) * (0.45 + 0.55 * body);
  // a refund smoulders: a dull red in the mist, and the currents it crosses run red for a moment
  let ember = vec3f(1.0, 0.26, 0.12);
  col += ember * (flow.w * 0.24 + loss * 0.08) * (0.45 + 0.55 * body);
  col += ember * thread * (flow.w * 0.4 + loss * 0.38);
  col += view.tintA.rgb * body * lamp * 0.03;

  return vec4f(col, 1.0);
}
