// Shared by every pass of the living background.

export struct Frame {
  cam: vec4f,      // camera x, y (world units), zoom (CSS px per world unit), time (s)
  prev: vec4f,     // last frame's camera x, y and zoom, then this frame's length (s)
  res: vec4f,      // viewport w, h (CSS px), then the flow phase and unused
  pointer: vec4f,  // pointer x, y (CSS px from the centre), then its velocity (CSS px/s)
  lantern: vec4f,  // the sprung pointer x, y (CSS px from the centre), its strength, unused
  tintA: vec4f,    // rgb, then energy: 0 for an empty build, towards 1 for a full one
  tintB: vec4f,    // rgb, then surge: a kick each time points are spent, which dies away
  accent: vec4f,   // rgb, unused
  drift: vec4f,    // how far the motes have drifted, x and y (layer px), then their tile (layer px)
  rush: vec4f,     // camera velocity x, y (world units/s), then zoom rate (1/s)
}

// A plane behind the tree pans and zooms by a fraction of the camera. This is the same mapping
// the stars in the WebGL background use, so every layer keeps its place against the others.
export fn layerScale(zoom: f32, depth: f32) -> f32 {
  return pow(zoom * 12.0, depth);
}

export fn layer(screen: vec2f, cam: vec2f, zoom: f32, depth: f32) -> vec2f {
  return screen / layerScale(zoom, depth) + cam * depth * 0.06;
}

// Where a spot on screen (uv) was a frame ago, for anything that lives on the tree's own plane.
export fn lastUv(uv: vec2f, view: Frame) -> vec2f {
  let world = view.cam.xy + (uv - 0.5) * view.res.xy / view.cam.z;
  return (world - view.prev.xy) * view.prev.z / view.res.xy + 0.5;
}

export fn within(uv: vec2f) -> f32 {
  return step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
}
