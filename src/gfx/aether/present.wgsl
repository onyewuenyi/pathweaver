// Hands the finished picture to the canvas the WebGL renderer reads. The canvas holds 8 bits a
// channel and the picture is mostly near-black, so it is stored as a square root (the reader
// squares it again) with a little noise: together they keep the dark gradients from banding.

@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;

fn grain(p: vec2f) -> f32 {
  var q = fract(p * vec2f(443.897, 441.423));
  q += dot(q, q.yx + 19.19);
  return fract((q.x + q.y) * q.x) - 0.5;
}

@fragment fn fs_main(@builtin(position) at: vec4f, @location(0) uv: vec2f) -> @location(0) vec4f {
  let c = max(textureSampleLevel(scene, samp, uv, 0.0).rgb, vec3f(0.0));
  return vec4f(sqrt(c) + grain(at.xy) / 255.0, 1.0);
}
