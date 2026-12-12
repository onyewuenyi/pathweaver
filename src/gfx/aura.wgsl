// Soft additive glows drawn over the tree: one instanced quad per glow, sized in world units but
// never smaller than a few pixels, so highlights and the route stay readable from far out.

struct View {
  cam: vec4f,   // camX, camY, 2*zoom/resX, 2*zoom/resY
  res: vec2f,   // viewport, CSS pixels
  zoom: f32,    // CSS pixels per world unit
  time: f32,
  field: f32,   // strength of the match glows
  route: f32,   // strength of the route glows
  pop: f32,     // scale of the target glow
  fade: f32,    // everything
}

struct Glow {
  pos: vec2f,
  radius: f32,
  kind: f32,    // 0 match, 1 route, 2 target
  color: vec4f, // rgb, and for a route glow its distance along the path
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> glows: array<Glow>;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) @interpolate(flat) kind: f32,
}

@vertex fn vs_main(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0),
  );
  let g = glows[i];
  let corner = corners[v];

  var spread = 2.4;
  var floorPx = 13.0;
  var scale = 1.0;
  if (g.kind > 0.5) {
    spread = 1.8;
    floorPx = 8.0;
  }
  if (g.kind > 1.5) {
    spread = 3.2;
    floorPx = 24.0;
    scale = view.pop;
  }
  let radiusPx = max(g.radius * spread * view.zoom, floorPx) * scale;
  let centre = (g.pos - view.cam.xy) * view.cam.zw * vec2f(1.0, -1.0);

  var out: Out;
  out.position = vec4f(centre + corner * radiusPx * 2.0 / view.res, 0.0, 1.0);
  out.uv = corner;
  out.color = g.color;
  out.kind = g.kind;
  return out;
}

@fragment fn fs_main(in: Out) -> @location(0) vec4f {
  let d = length(in.uv);
  let edge = 1.0 - smoothstep(0.8, 1.0, d);
  // once nodes are large the tree's own lighting carries them, so this layer steps back
  let far = 1.0 - smoothstep(0.1, 0.45, view.zoom);

  var a = 0.0;
  if (in.kind < 0.5) {
    a = exp(-d * d * 3.6) * view.field * mix(0.14, 0.6, far);
  } else if (in.kind < 1.5) {
    // a crest that runs from the build toward the target
    let wave = 0.7 + 0.3 * sin(view.time * 4.2 - in.color.a);
    a = exp(-d * d * 4.2) * view.route * wave * mix(0.035, 0.62, far);
  } else {
    let ring = exp(-pow((d - 0.56) * 6.0, 2.0));
    let breathe = 0.86 + 0.14 * sin(view.time * 2.4);
    // close in, the core would sit on the node's own art: only the ring outside it stays
    a = (exp(-d * d * 3.2) * 0.5 * far + ring * 0.34) * view.route * breathe * mix(0.22, 0.85, far);
  }
  a = clamp(a * edge * view.fade, 0.0, 1.0);
  // premultiplied: the canvas is composited additively over the tree
  return vec4f(in.color.rgb * a, a);
}
