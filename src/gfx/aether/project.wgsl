// Step four: take the pressure's slope out of the velocity. What is left neither piles up nor
// thins out, which is what makes a push curl round into eddies instead of just smearing.

@group(0) @binding(0) var state: texture_2d<f32>;
@group(0) @binding(1) var pressure: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let cell = 1.0 / vec2f(textureDimensions(pressure));
  let s = textureSampleLevel(state, samp, uv, 0.0);
  let left = textureSampleLevel(pressure, samp, uv - vec2f(cell.x, 0.0), 0.0).x;
  let right = textureSampleLevel(pressure, samp, uv + vec2f(cell.x, 0.0), 0.0).x;
  let above = textureSampleLevel(pressure, samp, uv - vec2f(0.0, cell.y), 0.0).x;
  let below = textureSampleLevel(pressure, samp, uv + vec2f(0.0, cell.y), 0.0).x;
  return vec4f(s.xy - 0.5 * vec2f(right - left, below - above), s.zw);
}
