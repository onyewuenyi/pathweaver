// Step one of the flow: carry last frame's field along itself, let it fade, and add what stirred
// it this frame. The field is kept on screen but belongs to the tree's plane, so it is first
// moved to where the camera now sees it.
//
// Each cell holds: velocity x, y (CSS px/s), light poured in by spending points, and the
// smoulder left by a refund.

import { Frame, lastUv, within } from "./common.wgsl";
import { simplex3d } from "@vgpu/wgsl-std/noise/simplex";

@group(0) @binding(0) var<uniform> view: Frame;
@group(0) @binding(1) var prevState: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
// world x, y, the time it starts, strength (negative for a refund, 0 for an empty slot)
@group(0) @binding(3) var<storage, read> bursts: array<vec4f, 8>;

// A slow, divergence-free drift that keeps anything poured into the field billowing.
fn drift(p: vec2f, t: f32) -> vec2f {
  let e = 0.3;
  let up = simplex3d(vec3f(p + vec2f(0.0, e), t));
  let down = simplex3d(vec3f(p - vec2f(0.0, e), t));
  let right = simplex3d(vec3f(p + vec2f(e, 0.0), t));
  let left = simplex3d(vec3f(p - vec2f(e, 0.0), t));
  return vec2f(up - down, left - right) / (2.0 * e);
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let res = view.res.xy;
  let zoom = view.cam.z;
  let time = view.cam.w;
  let dt = view.prev.w;
  let screen = (uv - 0.5) * res;
  let world = view.cam.xy + screen / zoom;

  let was = lastUv(uv, view);
  let grew = zoom / view.prev.z;
  let v = textureSampleLevel(prevState, samp, was, 0.0).xy * grew;
  let ambient = drift((screen + view.cam.xy * zoom) / 320.0, time * 0.03) * 4.0;
  let source = was - (v + ambient) * dt / (res * grew);
  var s = textureSampleLevel(prevState, samp, source, 0.0) * within(source);
  s = vec4f(s.xy * grew * exp(-dt * 0.55), s.z * exp(-dt * 0.32), s.w * exp(-dt * 0.5));

  // the pointer eases the field along with it: a light touch that takes a moment to tell
  let pull = view.pointer.zw;
  let speed = length(pull);
  if (speed > 1.0) {
    let d = screen - view.pointer.xy;
    let near = exp(-dot(d, d) / (72.0 * 72.0));
    s = vec4f(mix(s.xy, pull * 0.2, near * (1.0 - exp(-dt * 4.5))), s.z + near * min(speed, 900.0) * dt * 0.00012, s.w);
  }

  // spending or refunding points pours light in where it happened, with a twist to set it turning
  for (var i = 0; i < 8; i++) {
    let b = bursts[i];
    let age = time - b.z;
    if (b.w == 0.0 || age < 0.0 || age > 0.9) {
      continue;
    }
    let d = (world - b.xy) * zoom;
    let size = max(30.0, 120.0 * zoom) * sqrt(abs(b.w));
    let near = exp(-dot(d, d) / (size * size));
    let pour = near * abs(b.w) * dt * 1.15 * (1.0 - age / 0.9);
    let turn = select(-1.0, 1.0, (i & 1) == 0);
    s = vec4f(s.xy + vec2f(-d.y, d.x) / size * near * turn * 70.0 * dt, s.z + max(sign(b.w), 0.0) * pour, s.w + max(-sign(b.w), 0.0) * pour);
  }

  return vec4f(clamp(s.xy, vec2f(-1600.0), vec2f(1600.0)), min(s.zw, vec2f(3.0)));
}
