// Dust adrift in front of the mist: one small soft quad per mote. Nothing is stored for a mote.
// Its place is worked out afresh each frame from its number, the time and the camera, wrapped
// onto a tile a little larger than the view, so the same few hundred always fill the screen.
// The flow pushes them about, and a fast camera move draws them out into streaks.

import { Frame, layerScale } from "./common.wgsl";
import { hashU32, unitFloat } from "@vgpu/wgsl-std/hash";

@group(0) @binding(0) var<uniform> view: Frame;
@group(0) @binding(1) var state: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f, // along and across the streak, in mote radii
  @location(1) tone: vec4f,  // rgb, brightness
  @location(2) reach: f32,   // half the streak's length, in mote radii
}

fn rnd(i: u32, salt: u32) -> f32 {
  return unitFloat(hashU32(i * 7919u + salt * 104729u));
}

@vertex fn vs_main(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0),
  );
  let corner = corners[v];
  let res = view.res.xy;
  let zoom = view.cam.z;
  let time = view.cam.w;
  let tile = view.drift.z;
  let h = vec4f(rnd(i, 1u), rnd(i, 2u), rnd(i, 3u), rnd(i, 4u));

  // three sheets of dust at different distances behind the tree
  let band = f32(i % 3u);
  let depth = 0.16 + 0.09 * band;
  let k = layerScale(zoom, depth);

  let sway = vec2f(sin(time * (0.08 + 0.12 * h.z) + h.w * 6.28), cos(time * (0.07 + 0.1 * h.w) + h.z * 6.28)) * (6.0 + 14.0 * h.z);
  let adrift = view.drift.xy * (0.45 + 0.9 * h.z) + sway;
  let cell = fract(h.xy + (adrift - view.cam.xy * depth * 0.06) / tile + 0.5) - 0.5;
  var pos = cell * tile * k;

  let flow = textureSampleLevel(state, samp, pos / res + 0.5, 0.0);
  pos += flow.xy * 0.3;

  // how far this mote moves across the screen while the "shutter" is open
  let trail = (pos * depth * view.rush.z - view.rush.xy * depth * 0.06 * k + flow.xy * 0.2) * 0.05;
  let len = min(length(trail), 140.0);
  let along = select(vec2f(1.0, 0.0), trail / max(length(trail), 0.0001), len > 0.05);
  let across = vec2f(-along.y, along.x);

  // most are specks; a few are close to the eye, large and out of focus
  let close = step(0.93, h.x);
  let radius = max(1.15, (0.75 + 1.7 * h.w * h.w + 0.45 * band) * mix(1.0, k, 0.55)) * (1.0 + 3.2 * close);
  let halo = radius * 3.0;
  let half = len * 0.5;
  let at = pos + along * corner.x * (halo + half) + across * corner.y * halo;

  let off = pos - view.lantern.xy;
  let lamp = exp(-dot(off, off) / (320.0 * 320.0)) * view.lantern.z;
  let twinkle = 0.6 + 0.4 * sin(time * (0.14 + 0.42 * h.z) + h.w * 40.0);
  let lit = (0.26 + 0.95 * h.y * h.y) * (1.0 - 0.72 * close) * twinkle * (0.8 + 0.4 * view.tintA.w + 0.4 * view.tintB.w) * (1.0 + 0.45 * lamp + 1.6 * flow.z);

  var out: Out;
  out.position = vec4f(at / (res * 0.5) * vec2f(1.0, -1.0), 0.0, 1.0);
  out.local = vec2f(corner.x * (halo + half), corner.y * halo) / radius;
  // a streak spreads the same light over more ground
  out.tone = vec4f(mix(vec3f(0.8, 0.88, 1.0), view.accent.rgb, 0.3 + 0.55 * h.x), lit / (1.0 + 0.45 * half / radius));
  out.reach = half / radius;
  return out;
}

@fragment fn fs_main(in: Out) -> @location(0) vec4f {
  let x = max(abs(in.local.x) - in.reach, 0.0);
  let glow = exp(-(x * x + in.local.y * in.local.y) * 1.1) * in.tone.a;
  return vec4f(in.tone.rgb * glow, 0.0);
}
