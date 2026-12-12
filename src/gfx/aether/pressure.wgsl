// Step three, run several times: relax the pressure towards the one that cancels the divergence.

@group(0) @binding(0) var pressure: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let cell = 1.0 / vec2f(textureDimensions(pressure));
  let here = textureSampleLevel(pressure, samp, uv, 0.0);
  let left = textureSampleLevel(pressure, samp, uv - vec2f(cell.x, 0.0), 0.0).x;
  let right = textureSampleLevel(pressure, samp, uv + vec2f(cell.x, 0.0), 0.0).x;
  let above = textureSampleLevel(pressure, samp, uv - vec2f(0.0, cell.y), 0.0).x;
  let below = textureSampleLevel(pressure, samp, uv + vec2f(0.0, cell.y), 0.0).x;
  return vec4f((left + right + above + below - here.y) * 0.25, here.y, 0.0, 1.0);
}
