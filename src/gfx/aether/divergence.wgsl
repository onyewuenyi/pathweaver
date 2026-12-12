// Step two: measure how much the carried field piles up or thins out in each cell. The solver
// starts from last frame's pressure, moved with the camera, so it needs few rounds to settle.
// Out: pressure guess, divergence.

import { Frame, lastUv, within } from "./common.wgsl";

@group(0) @binding(0) var<uniform> view: Frame;
@group(0) @binding(1) var state: texture_2d<f32>;
@group(0) @binding(2) var prevPressure: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let cell = 1.0 / vec2f(textureDimensions(state));
  let left = textureSampleLevel(state, samp, uv - vec2f(cell.x, 0.0), 0.0).x;
  let right = textureSampleLevel(state, samp, uv + vec2f(cell.x, 0.0), 0.0).x;
  let above = textureSampleLevel(state, samp, uv - vec2f(0.0, cell.y), 0.0).y;
  let below = textureSampleLevel(state, samp, uv + vec2f(0.0, cell.y), 0.0).y;
  let was = lastUv(uv, view);
  let guess = textureSampleLevel(prevPressure, samp, was, 0.0).x * within(was) * 0.8;
  return vec4f(guess, 0.5 * ((right - left) + (below - above)), 0.0, 1.0);
}
