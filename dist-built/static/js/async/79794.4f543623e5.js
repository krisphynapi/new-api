"use strict";(self.rspackChunknewapi_web=self.rspackChunknewapi_web||[]).push([[79794],{22409(e,t,r){r.r(t);var a=r(72361),o=r(68413),l=r(11980),i=r(80623),n=r(58456),s=r(73027),c=r(18385),f=r(33044),p=r(42781),h=r(16551),d=r(2538);let m=["full","left","right","center"],u={glass:[0,0,0,0],chrome:[1,0,0,0]},v=[1,.5],g=[2.7,3.9,5.6,8.1,11.6],x=[.26,.23,.2,.17,.14],y=[1,1.3,1.8,2.6,3.6],b=[1,.8,.52,.32,.2],w=g.length,M={plus:0,dots:1},z=[[.37,.61],[.83,.12],[.21,.88],[.66,.44],[.05,.27]],k=[[.2,-.78],[-.72,.02],[.58,-.06],[-.24,.62],[.8,.3]],S=[.84,.62,.44,.28,.14],I=[[.98,.78],[.9,.7],[.84,.64],[.8,.6],[.76,.56]],L=2*Math.PI,_=`
struct Frame {
  view: vec4f,
  eye: vec4f,
  forward: vec4f,
  right: vec4f,
  up: vec4f,
  shard: vec4f,
  accent: vec4f,
  marker: vec4f,
  surface: vec4f,
}

struct Layer {
  view: vec4f,
  look: vec4f,
}

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat, first) center: vec4f,
  @location(1) @interpolate(flat, first) axis: vec4f,
  @location(2) @interpolate(flat, first) normal: vec4f,
  @location(3) @interpolate(flat, first) p01: vec4f,
  @location(4) @interpolate(flat, first) p23: vec4f,
  @location(5) @interpolate(flat, first) p4: vec4f,
  @location(6) @interpolate(flat, first) topA: vec4f,
  @location(7) @interpolate(flat, first) topB: vec4f,
  @location(8) @interpolate(flat, first) topC: vec4f,
  @location(9) @interpolate(flat, first) bottomA: vec4f,
  @location(10) @interpolate(flat, first) bottomB: vec4f,
  @location(11) @interpolate(flat, first) bottomC: vec4f,
}

struct FragmentOut {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

@group(0) @binding(0) var<uniform> scene: Frame;
@group(0) @binding(1) var<storage, read> shards: array<vec4f>;
@group(0) @binding(2) var<uniform> layerInfo: Layer;

fn project(world: vec3f) -> vec3f {
  let offset = world - scene.eye.xyz;
  let depth = max(dot(offset, scene.forward.xyz), 0.05);
  let x = dot(offset, scene.right.xyz);
  let y = dot(offset, scene.up.xyz);
  return vec3f(layerInfo.view.x * 0.5 + x * layerInfo.view.z / depth, layerInfo.view.y * 0.5 - y * layerInfo.view.z / depth, depth);
}

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) instance: u32) -> VertexOut {
  let index = instance * 6u;
  let a = shards[index];
  let b = shards[index + 1u];
  let c = shards[index + 2u];
  let d = shards[index + 3u];
  let e = shards[index + 4u];
  let f = shards[index + 5u];
  let center = a.xyz;
  let size = a.w;
  let axis = normalize(b.xyz);
  let normal = normalize(c.xyz);
  let side = normalize(cross(normal, axis));

  var out: VertexOut;
  let middle = project(center);
  if (middle.z < 0.35 || size <= 0.0) {
    out.position = vec4f(2.0, 2.0, 0.5, 1.0);
    return out;
  }

  let count = i32(f.z);
  let points = array<vec2f, 5>(d.xy, d.zw, e.xy, e.zw, f.xy);
  var low = vec2f(1e9);
  var high = vec2f(-1e9);
  var tops = array<vec2f, 5>(vec2f(0.0), vec2f(0.0), vec2f(0.0), vec2f(0.0), vec2f(0.0));
  var bottoms = array<vec2f, 5>(vec2f(0.0), vec2f(0.0), vec2f(0.0), vec2f(0.0), vec2f(0.0));
  for (var i = 0; i < 5; i += 1) {
    let corner = points[min(i, count - 1)];
    let onPlate = center + (axis * corner.x + side * corner.y) * size;
    let top = project(onPlate + normal * b.w * size);
    let bottom = project(onPlate - normal * b.w * size);
    tops[i] = top.xy;
    bottoms[i] = bottom.xy;
    low = min(low, min(top.xy, bottom.xy));
    high = max(high, max(top.xy, bottom.xy));
  }
  low -= vec2f(2.0);
  high += vec2f(2.0);
  let corners = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let pixel = mix(low, high, corners[vertexIndex]);
  out.position = vec4f(pixel.x / layerInfo.view.x * 2.0 - 1.0, 1.0 - pixel.y / layerInfo.view.y * 2.0, 0.5, 1.0);
  out.center = a;
  out.axis = vec4f(axis, b.w);
  out.normal = vec4f(normal, c.w);
  out.p01 = d;
  out.p23 = e;
  out.p4 = f;
  out.topA = vec4f(tops[0], tops[1]);
  out.topB = vec4f(tops[2], tops[3]);
  out.topC = vec4f(tops[4], 0.0, 0.0);
  out.bottomA = vec4f(bottoms[0], bottoms[1]);
  out.bottomB = vec4f(bottoms[2], bottoms[3]);
  out.bottomC = vec4f(bottoms[4], 0.0, 0.0);
  return out;
}

fn cross2(a: vec2f, b: vec2f) -> f32 {
  return a.x * b.y - a.y * b.x;
}

fn outlineCoverage(p: vec2f, points: array<vec2f, 5>, count: i32) -> f32 {
  var area = 0.0;
  for (var i = 0; i < 5; i += 1) {
    if (i < count) {
      area += cross2(points[i], points[(i + 1) % count]);
    }
  }
  let orient = select(-1.0, 1.0, area > 0.0);
  var distance = -1e9;
  for (var i = 0; i < 5; i += 1) {
    if (i < count) {
      let a = points[i];
      let edge = points[(i + 1) % count] - a;
      let span = length(edge);
      if (span > 1e-4) {
        let n = vec2f(edge.y, -edge.x) * (orient / span);
        distance = max(distance, dot(p - a, n));
      }
    }
  }
  return clamp(0.5 - distance, 0.0, 1.0);
}

struct Prism {
  points: array<vec2f, 5>,
  count: i32,
  half: f32,
}

struct Hit {
  near: f32,
  far: f32,
  normal: vec3f,
}

fn plane(prism: Prism, k: i32) -> vec4f {
  if (k == 0) { return vec4f(0.0, 0.0, 1.0, prism.half); }
  if (k == 1) { return vec4f(0.0, 0.0, -1.0, prism.half); }
  let a = prism.points[k - 2];
  let b = prism.points[(k - 1) % prism.count];
  let edge = b - a;
  let n = normalize(vec2f(edge.y, -edge.x));
  return vec4f(n, 0.0, dot(n, a));
}

fn trace(prism: Prism, ro: vec3f, rd: vec3f) -> Hit {
  var hit: Hit;
  hit.near = -1e9;
  hit.far = 1e9;
  hit.normal = vec3f(0.0, 0.0, 1.0);
  for (var k = 0; k < 7; k += 1) {
    if (k < prism.count + 2) {
      let p = plane(prism, k);
      let denom = dot(p.xyz, rd);
      let gap = p.w - dot(p.xyz, ro);
      if (abs(denom) < 1e-7) {
        if (gap < 0.0) { hit.far = -1e9; }
      } else {
        let t = gap / denom;
        if (denom < 0.0) {
          if (t > hit.near) {
            hit.near = t;
            hit.normal = p.xyz;
          }
        } else if (t < hit.far) {
          hit.far = t;
        }
      }
    }
  }
  return hit;
}

fn exitFrom(prism: Prism, ro: vec3f, rd: vec3f) -> vec4f {
  var best = 1e9;
  var normal = vec3f(0.0, 0.0, -1.0);
  for (var k = 0; k < 7; k += 1) {
    if (k < prism.count + 2) {
      let p = plane(prism, k);
      let denom = dot(p.xyz, rd);
      if (denom > 1e-6) {
        let t = (p.w - dot(p.xyz, ro)) / denom;
        if (t < best) {
          best = t;
          normal = p.xyz;
        }
      }
    }
  }
  return vec4f(normal, max(best, 0.0));
}

fn rectLight(r: vec3f, dir: vec3f, across: vec3f, extent: vec2f, soft: f32) -> f32 {
  let facing = dot(r, dir);
  if (facing <= 0.0) { return 0.0; }
  let up = cross(dir, across);
  let u = dot(r, across) / facing;
  let v = dot(r, up) / facing;
  let a = 1.0 - smoothstep(extent.x - soft, extent.x + soft, abs(u));
  let b = 1.0 - smoothstep(extent.y - soft, extent.y + soft, abs(v));
  return a * b;
}

const KEY_DIR = vec3f(-0.28, 0.72, 0.64) / length(vec3f(-0.28, 0.72, 0.64));
const KEY_ACROSS = vec3f(0.92, 0.0, 0.4) / length(vec3f(0.92, 0.0, 0.4));
const LEFT_DIR = vec3f(-0.86, 0.12, 0.5) / length(vec3f(-0.86, 0.12, 0.5));
const LEFT_ACROSS = vec3f(0.5, 0.0, 0.86) / length(vec3f(0.5, 0.0, 0.86));
const RIM_DIR = vec3f(0.78, 0.22, -0.58) / length(vec3f(0.78, 0.22, -0.58));
const RIM_ACROSS = vec3f(0.6, 0.0, 0.8) / length(vec3f(0.6, 0.0, 0.8));
const TOP_DIR = vec3f(0.05, 0.94, -0.33) / length(vec3f(0.05, 0.94, -0.33));
const TOP_ACROSS = vec3f(1.0, 0.0, 0.0);

fn lobe(r: vec3f, dir: vec3f, width: f32) -> f32 {
  return exp((dot(r, dir) - 1.0) / (width * width));
}

fn studio(r: vec3f, soft: f32, accent: vec3f, ink: vec3f) -> vec3f {
  let sky = clamp(r.y * 0.5 + 0.5, 0.0, 1.0);
  var col = mix(ink * 0.03, ink * 0.12 + accent * 0.03, smoothstep(0.25, 0.95, sky));
  col += mix(ink, vec3f(1.0), 0.6) * lobe(r, KEY_DIR, 0.38) * 3.6;
  col += mix(accent, vec3f(1.0), 0.2) * lobe(r, RIM_DIR, 0.34) * 3.4;
  col += vec3f(1.0, 0.98, 1.0) * rectLight(r, LEFT_DIR, LEFT_ACROSS, vec2f(0.12, 0.8), 0.08 + soft) * 3.2;
  col += vec3f(1.0, 0.98, 1.0) * rectLight(r, TOP_DIR, TOP_ACROSS, vec2f(0.9, 0.1), 0.08 + soft) * 2.6;
  return col;
}

fn studioLight(r: vec3f, soft: f32, accent: vec3f) -> vec3f {
  let ground = vec3f(0.2, 0.2, 0.23);
  let skyTone = vec3f(0.97, 0.97, 0.99);
  var col = mix(ground, skyTone, smoothstep(-0.08 - soft, 0.16 + soft, r.y));
  col = mix(col, vec3f(0.55, 0.55, 0.6), lobe(r, vec3f(0.0, -1.0, 0.0), 0.5) * 0.4);
  col += vec3f(0.4) * rectLight(r, KEY_DIR, KEY_ACROSS, vec2f(0.46, 0.3), 0.07 + soft);
  col -= vec3f(0.55) * rectLight(r, LEFT_DIR, LEFT_ACROSS, vec2f(0.1, 0.85), 0.05 + soft);
  col -= vec3f(0.45) * rectLight(r, RIM_DIR, RIM_ACROSS, vec2f(0.12, 0.9), 0.05 + soft);
  return clamp(col, vec3f(0.05), vec3f(1.2));
}

fn schlick(cosine: f32, f0: f32) -> f32 {
  return f0 + (1.0 - f0) * pow(1.0 - clamp(cosine, 0.0, 1.0), 5.0);
}

fn rayFor(pixel: vec2f) -> vec3f {
  let x = pixel.x - layerInfo.view.x * 0.5;
  let y = layerInfo.view.y * 0.5 - pixel.y;
  return normalize(scene.forward.xyz * layerInfo.view.z + scene.right.xyz * x + scene.up.xyz * y);
}

struct Surface {
  coverage: f32,
  color: vec3f,
  alpha: f32,
  depth: f32,
}

fn shade(pixel: vec2f, in: VertexOut) -> Surface {
  let center = in.center.xyz;
  let size = in.center.w;
  let axis = in.axis.xyz;
  let plateNormal = in.normal.xyz;
  let side = normalize(cross(plateNormal, axis));
  var prism: Prism;
  prism.points = array<vec2f, 5>(in.p01.xy, in.p01.zw, in.p23.xy, in.p23.zw, in.p4.xy);
  prism.count = i32(in.p4.z);
  prism.half = in.axis.w;

  let eye = scene.eye.xyz;
  let toLocal = mat3x3f(axis.x, side.x, plateNormal.x, axis.y, side.y, plateNormal.y, axis.z, side.z, plateNormal.z);
  let fromLocal = mat3x3f(axis, side, plateNormal);
  let origin = toLocal * (eye - center) / size;

  let rd = rayFor(pixel);
  let ray = toLocal * rd;
  let denom = dot(ray, vec3f(0.0, 0.0, 1.0));
  let flatT = -origin.z / select(denom, 1e-4, abs(denom) < 1e-4);
  let flatPoint = origin.xy + ray.xy * flatT;
  let footprint = max(length(fwidth(flatPoint)) * 0.7, 1e-4);
  let softBase = clamp(length(fwidth(reflect(rd, plateNormal))) * 0.5, 0.0, 0.5);

  let primary = trace(prism, origin, ray);
  let tops = array<vec2f, 5>(in.topA.xy, in.topA.zw, in.topB.xy, in.topB.zw, in.topC.xy);
  let bottoms = array<vec2f, 5>(in.bottomA.xy, in.bottomA.zw, in.bottomB.xy, in.bottomB.zw, in.bottomC.xy);
  let coverage = max(outlineCoverage(pixel, tops, prism.count), outlineCoverage(pixel, bottoms, prism.count));

  var surface: Surface;
  let facing = select(-1.0, 1.0, origin.z > 0.0);
  let capT = (facing * prism.half - origin.z) / select(ray.z, -1e-4 * facing, abs(ray.z) < 1e-4);
  let missed = primary.near > primary.far;
  let hitT = select(primary.near, capT, missed);
  let hitNormal = select(primary.normal, vec3f(0.0, 0.0, facing), missed);
  surface.coverage = select(0.0, coverage, hitT > 0.0);
  surface.color = vec3f(0.0);
  surface.alpha = 0.0;
  surface.depth = 1.0;
  if (surface.coverage <= 0.0) { return surface; }
  let mainRay = ray;

  let local = origin + mainRay * hitT;
  let worldRay = fromLocal * mainRay;
  let viewDepth = max(hitT * size * dot(worldRay, scene.forward.xyz), 0.05);
  surface.depth = clamp(1.0 - 0.3 / viewDepth, 0.0, 1.0);

  let radius = max(prism.half * 1.15, footprint * 2.5);
  var n = hitNormal;
  var bevel = 0.0;
  if (abs(n.z) > 0.5) {
    var gap = 1e9;
    for (var k = 2; k < 7; k += 1) {
      if (k < prism.count + 2) {
        let p = plane(prism, k);
        gap = min(gap, p.w - dot(p.xy, local.xy));
      }
    }
    var toward = vec2f(0.0);
    for (var k = 2; k < 7; k += 1) {
      if (k < prism.count + 2) {
        let p = plane(prism, k);
        let g = p.w - dot(p.xy, local.xy);
        toward += p.xy * exp(-(g - gap) / (radius * 0.35));
      }
    }
    toward = normalize(toward);
    bevel = clamp(1.0 - gap / radius, 0.0, 1.0);
    let angle = bevel * bevel * 0.7853982;
    n = normalize(n * cos(angle) + vec3f(toward, 0.0) * sin(angle));
  } else {
    let gap = prism.half - abs(local.z);
    bevel = clamp(1.0 - gap / radius, 0.0, 1.0);
    let angle = bevel * bevel * 0.7853982;
    n = normalize(n * cos(angle) + vec3f(0.0, 0.0, sign(local.z)) * sin(angle));
  }
  let bendRate = 1.8 / max(radius / footprint, 1.0);
  let normal = normalize(fromLocal * n);
  let view = -worldRay;
  let reflected = reflect(worldRay, normal);
  let soft = softBase + bendRate * smoothstep(0.0, 0.25, bevel) * 1.2 + clamp(footprint * 0.6, 0.0, 0.5);
  let ndv = clamp(dot(normal, view), 0.0, 1.0);

  let accent = scene.accent.rgb;
  let base = scene.shard.rgb;
  let world = center + fromLocal * local * size;
  let height = clamp(0.5 + world.y * 0.45, 0.0, 1.0);
  let tone = mix(accent, base, height);
  let body = mix(tone, mix(base, accent, 0.5), in.normal.w * 0.3);
  let mode = scene.surface.x;
  let lightMode = scene.up.w > 0.5;
  let wrap = clamp(dot(normal, KEY_DIR) * 0.5 + 0.5, 0.0, 1.0);

  var color = vec3f(0.0);
  var alpha = 1.0;
  let chrome = mode > 0.5;
  if (lightMode) {
    let env = studioLight(reflected, soft, accent);
    if (chrome) {
      color = env * mix(body, vec3f(1.0), 0.6);
    } else {
      let fresnel = schlick(ndv, 0.05);
      let diffuse = clamp(dot(normal, KEY_DIR) * 0.5 + 0.5, 0.0, 1.0);
      alpha = clamp(0.32 + fresnel * 0.5 + (1.0 - abs(n.z)) * 0.5, 0.0, 1.0);
      color = mix(body, vec3f(1.0), 0.15) * (0.5 + 0.4 * diffuse) * alpha + (env - vec3f(0.78)) * fresnel * 0.8;
    }
  } else if (chrome) {
    let env = studio(reflected, soft, accent, body);
    color = env * mix(body, vec3f(1.0), 0.55) * 0.9 + body * 0.02;
  } else {
    let fresnel = schlick(ndv, 0.04);
    let env = studio(reflected, soft, accent, body);
    var light = vec3f(0.0);
    var cursor = local;
    var direction = toLocal * refract(worldRay, normal, 1.0 / 1.5);
    var travelled = 0.0;
    var carry = 1.0 - fresnel;
    var through = 0.0;
    for (var bounce = 0; bounce < 3; bounce += 1) {
      let outlet = exitFrom(prism, cursor, direction);
      travelled += outlet.w;
      cursor = cursor + direction * outlet.w;
      let outward = outlet.xyz;
      let escaped = refract(direction, -outward, 1.5);
      if (dot(escaped, escaped) > 0.0) {
        let leave = schlick(dot(direction, outward), 0.04);
        let worldOut = normalize(fromLocal * escaped);
        let absorb = exp(-(vec3f(1.0) - body) * travelled * size * 22.0);
        let straight = smoothstep(0.97, 0.999, dot(worldOut, worldRay));
        let energy = carry * (1.0 - leave);
        light += studio(worldOut, soft * 2.0 + 0.04, accent, body) * absorb * energy * (1.0 - straight) * 2.0;
        through += energy * straight * (absorb.r + absorb.g + absorb.b) / 3.0;
        carry *= leave;
      }
      direction = reflect(direction, outward);
    }
    let edge = max(pow(1.0 - abs(n.z), 1.2), bevel * bevel * 0.85);
    let glow = mix(mix(body, accent, 0.35), vec3f(1.0), 0.28) * edge * (0.35 + 0.45 * wrap);
    color = env * fresnel * 0.85 + light * (1.0 - smoothstep(0.0, 0.6, bevel)) + body * 0.02 + glow;
    alpha = clamp(1.0 - through + edge * 0.25, 0.0, 1.0);
  }

  color *= select(1.3, 1.0, lightMode);
  let haze = smoothstep(3.5, 12.0, viewDepth) * layerInfo.look.x;
  let hazeColor = select(mix(base, accent, 0.5) * 0.3, mix(base, vec3f(1.0), 0.72), lightMode);
  color = mix(color, hazeColor * alpha + color * 0.3, haze);
  let flash = in.p4.w;
  color += mix(accent, vec3f(1.0), 0.35) * flash * select(0.5, 0.0, lightMode) * max(alpha, 0.35);
  alpha = max(alpha, flash * 0.45 * select(1.0, 0.0, lightMode));
  surface.color = color;
  surface.alpha = alpha;
  return surface;
}

@fragment
fn fs_solid(in: VertexOut) -> FragmentOut {
  let surface = shade(in.position.xy, in);
  if (surface.coverage < 0.999 || surface.alpha < 0.6) { discard; }
  var out: FragmentOut;
  out.color = vec4f(surface.color, surface.alpha);
  out.depth = surface.depth;
  return out;
}

@fragment
fn fs_edge(in: VertexOut) -> FragmentOut {
  let surface = shade(in.position.xy, in);
  if (surface.coverage <= 0.001 || (surface.coverage >= 0.9996 && surface.alpha >= 0.62)) { discard; }
  var out: FragmentOut;
  out.color = vec4f(surface.color, surface.alpha) * surface.coverage;
  out.depth = surface.depth;
  return out;
}
`,A=`
struct Spread { texel: vec4f }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var<uniform> spreadInfo: Spread;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let sigma = max(spreadInfo.texel.z, 0.3);
  let reach = min(i32(ceil(sigma * 2.6)), 20);
  var total = textureSampleLevel(source, linearSampler, uv, 0.0);
  var weight = 1.0;
  for (var i = 1; i <= reach; i += 1) {
    let w = exp(-f32(i * i) / (2.0 * sigma * sigma));
    let o = spreadInfo.texel.xy * f32(i);
    total += (textureSampleLevel(source, linearSampler, uv + o, 0.0) + textureSampleLevel(source, linearSampler, uv - o, 0.0)) * w;
    weight += 2.0 * w;
  }
  return total / weight;
}
`,F=`
struct Shade {
  info: vec4f,
  more: vec4f,
}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var depthMap: texture_depth_2d;
@group(0) @binding(2) var<uniform> shadeInfo: Shade;

@fragment
fn fs_main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let bounds = vec2i(textureDimensions(source)) - vec2i(1);
  let here = vec2i(pixel.xy);
  let color = textureLoad(source, here, 0);
  if (color.a <= 0.002 || shadeInfo.info.z <= 0.0) { return color; }
  let depth = textureLoad(depthMap, here, 0);
  let east = textureLoad(depthMap, clamp(here + vec2i(1, 0), vec2i(0), bounds), 0);
  let west = textureLoad(depthMap, clamp(here - vec2i(1, 0), vec2i(0), bounds), 0);
  let south = textureLoad(depthMap, clamp(here + vec2i(0, 1), vec2i(0), bounds), 0);
  let north = textureLoad(depthMap, clamp(here - vec2i(0, 1), vec2i(0), bounds), 0);
  let limit = shadeInfo.more.x * 0.5;
  let slopeX = clamp(select(east - depth, depth - west, abs(depth - west) < abs(east - depth)), -limit, limit);
  let slopeY = clamp(select(south - depth, depth - north, abs(depth - north) < abs(south - depth)), -limit, limit);
  var occlusion = 0.0;
  for (var i = 1; i <= 12; i += 1) {
    let offset = -shadeInfo.info.xy * f32(i);
    let probe = clamp(vec2i(pixel.xy + offset), vec2i(0), bounds);
    let other = textureLoad(depthMap, probe, 0);
    let expected = depth + slopeX * offset.x + slopeY * offset.y;
    let closer = smoothstep(shadeInfo.more.x * 0.6, shadeInfo.more.x * 2.4, expected - other);
    let reach = 1.0 - f32(i - 1) / 12.0;
    occlusion = max(occlusion, closer * reach * reach);
  }
  return vec4f(color.rgb * (1.0 - occlusion * shadeInfo.info.z), color.a);
}
`,R=`
struct Blend { info: vec4f }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var<uniform> mixInfo: Blend;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  return textureSampleLevel(source, linearSampler, uv, 0.0) * mixInfo.info.x;
}
`,E=`
struct Frame {
  view: vec4f,
  eye: vec4f,
  forward: vec4f,
  right: vec4f,
  up: vec4f,
  shard: vec4f,
  accent: vec4f,
  marker: vec4f,
  surface: vec4f,
}

struct MarkerOut {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat, first) shape: vec4f,
  @location(2) @interpolate(flat, first) light: vec4f,
}

@group(0) @binding(0) var<uniform> scene: Frame;
@group(0) @binding(1) var<storage, read> markers: array<vec4f>;

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32, @builtin(instance_index) instance: u32) -> MarkerOut {
  let a = markers[instance * 2u];
  let b = markers[instance * 2u + 1u];
  let offset = a.xyz - scene.eye.xyz;
  let depth = max(dot(offset, scene.forward.xyz), 0.05);
  let center = vec2f(
    scene.view.x * 0.5 + dot(offset, scene.right.xyz) * scene.view.z / depth,
    scene.view.y * 0.5 - dot(offset, scene.up.xyz) * scene.view.z / depth,
  );
  let pixel = scene.marker.y;
  let size = scene.marker.z * clamp(sqrt(scene.marker.w / depth), 0.6, 1.3) * b.z;
  let blur = min(scene.forward.w * abs(1.0 - scene.eye.w / depth), scene.right.w) * 0.18;
  let frame = b.y;
  let reach = select(size, size * 2.6, frame > 0.001) + blur + 1.5 * pixel;
  let corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let corner = corners[vertexIndex % 6u] * reach;
  var out: MarkerOut;
  if (depth < 0.35 || a.w <= 0.002) {
    out.position = vec4f(2.0, 2.0, 0.5, 1.0);
    return out;
  }
  let at = center + corner;
  out.position = vec4f(at.x / scene.view.x * 2.0 - 1.0, 1.0 - at.y / scene.view.y * 2.0, 0.5, 1.0);
  out.local = corner;
  out.shape = vec4f(size, blur, frame, pixel);
  out.light = vec4f(b.x, a.w, 0.0, 0.0);
  return out;
}

fn bar(value: f32, edge: f32, soft: f32) -> f32 {
  return clamp((edge - value) / soft + 0.5, 0.0, 1.0);
}

@fragment
fn fs_main(in: MarkerOut) -> @location(0) vec4f {
  let size = in.shape.x;
  let blur = in.shape.y;
  let frame = in.shape.z;
  let pixel = in.shape.w;
  let q = abs(in.local);
  let soft = 1.0 + blur;
  let thick = 0.6 * pixel + blur * 0.5;
  let energy = (0.6 * pixel) / thick;
  var cover = 0.0;
  if (scene.marker.x < 0.5) {
    let across = bar(q.x, size, soft) * bar(q.y, thick, soft);
    let down = bar(q.y, size, soft) * bar(q.x, thick, soft);
    cover = max(across, down) * energy;
  } else {
    cover = bar(length(in.local), size * 0.42 + blur * 0.3, soft) * mix(1.0, energy, 0.6);
  }
  if (frame > 0.001) {
    let edge = size * 2.3;
    let span = edge * 0.45;
    let line = 0.5 * pixel;
    let sides = bar(abs(q.x - edge), line, 1.0) * bar(edge - span - q.y, 0.0, 1.0) * bar(q.y - edge - line, 0.0, 1.0);
    let caps = bar(abs(q.y - edge), line, 1.0) * bar(edge - span - q.x, 0.0, 1.0) * bar(q.x - edge - line, 0.0, 1.0);
    cover = max(cover, max(sides, caps) * frame * 0.85);
  }
  let glow = in.light.x;
  let fade = in.light.y;
  let tint = mix(scene.shard.rgb, scene.accent.rgb, 0.4);
  if (scene.up.w > 0.5) {
    let ink = (1.0 - exp(-glow * 1.6)) * 0.85 * cover * fade;
    return vec4f(mix(tint, scene.accent.rgb, 0.5) * 0.55 * ink, ink);
  }
  let light = cover * glow * fade;
  let color = (1.0 - exp(-mix(tint, vec3f(1.0), 0.35) * light * 1.6)) * 1.4;
  return vec4f(color, max(max(color.r, color.g), color.b) * 0.8);
}
`,O=`
struct Bloom { texel: vec4f }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var<uniform> bloom: Bloom;

fn bright(uv: vec2f) -> vec3f {
  let color = textureSampleLevel(source, linearSampler, uv, 0.0).rgb;
  let peak = max(max(color.r, color.g), color.b);
  return color * smoothstep(bloom.texel.z, bloom.texel.z + bloom.texel.w, peak);
}

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let o = bloom.texel.xy;
  let total = bright(uv + vec2f(o.x, o.y)) + bright(uv + vec2f(-o.x, o.y)) + bright(uv + vec2f(o.x, -o.y)) + bright(uv - o);
  return vec4f(total * 0.25, 0.0);
}
`,C=`
struct Bloom { texel: vec4f }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var<uniform> bloom: Bloom;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let o = bloom.texel.xy;
  var color = textureSampleLevel(source, linearSampler, uv, 0.0) * 0.25;
  color += textureSampleLevel(source, linearSampler, uv + vec2f(o.x, o.y), 0.0) * 0.1875;
  color += textureSampleLevel(source, linearSampler, uv + vec2f(-o.x, o.y), 0.0) * 0.1875;
  color += textureSampleLevel(source, linearSampler, uv + vec2f(o.x, -o.y), 0.0) * 0.1875;
  color += textureSampleLevel(source, linearSampler, uv - o, 0.0) * 0.1875;
  return color;
}
`,T=`
struct Bloom { texel: vec4f }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var<uniform> bloom: Bloom;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let delta = bloom.texel.xy;
  var color = textureSampleLevel(source, linearSampler, uv, 0.0) * 0.181862;
  color += (textureSampleLevel(source, linearSampler, uv + delta * 1.423135, 0.0) + textureSampleLevel(source, linearSampler, uv - delta * 1.423135, 0.0)) * 0.284316;
  color += (textureSampleLevel(source, linearSampler, uv + delta * 3.326702, 0.0) + textureSampleLevel(source, linearSampler, uv - delta * 3.326702, 0.0)) * 0.106598;
  color += (textureSampleLevel(source, linearSampler, uv + delta * 5.242989, 0.0) + textureSampleLevel(source, linearSampler, uv - delta * 5.242989, 0.0)) * 0.018156;
  return color;
}
`,P=`
struct Finish {
  info: vec4f,
  paper: vec4f,
  mode: vec4f,
}
@group(0) @binding(0) var sceneTexture: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var bloom0: texture_2d<f32>;
@group(0) @binding(3) var bloom1: texture_2d<f32>;
@group(0) @binding(4) var bloom2: texture_2d<f32>;
@group(0) @binding(5) var bloom3: texture_2d<f32>;
@group(0) @binding(6) var<uniform> finish: Finish;

fn hash12(value: vec2f) -> f32 {
  let p = fract(value * vec2f(0.1031, 0.1030));
  let mixed = p + dot(p, p.yx + 33.33);
  return fract((mixed.x + mixed.y) * mixed.x);
}

fn smootherstep(x: f32) -> f32 {
  let t = clamp(x, 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

@fragment
fn fs_main(@location(0) uv: vec2f, @builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let scene = textureLoad(sceneTexture, vec2i(pixel.xy), 0);
  let alpha = clamp(scene.a, 0.0, 1.0);
  let noise = hash12(floor(pixel.xy) + vec2f(finish.info.y, finish.info.y * 1.618)) - 0.5;
  let grain = 1.0 + noise * finish.info.x;
  var rgb = vec3f(0.0);
  var a = alpha;
  if (finish.mode.x > 0.5) {
    rgb = clamp(scene.rgb, vec3f(0.0), vec3f(alpha)) * grain;
  } else {
    var halo = textureSampleLevel(bloom0, linearSampler, uv, 0.0).rgb * 0.4;
    halo += textureSampleLevel(bloom1, linearSampler, uv, 0.0).rgb * 0.3;
    halo += textureSampleLevel(bloom2, linearSampler, uv, 0.0).rgb * 0.2;
    halo += textureSampleLevel(bloom3, linearSampler, uv, 0.0).rgb * 0.1;
    halo = halo * finish.info.z;
    rgb = (1.0 - exp(-max(scene.rgb, vec3f(0.0)) * finish.info.w)) * grain + halo / (1.0 + halo);
    a = max(alpha, max(max(rgb.r, rgb.g), rgb.b));
  }
  let vignette = finish.mode.y;
  if (vignette > 0.0) {
    let size = vec2f(textureDimensions(sceneTexture));
    let reach = max(vignette * 0.5 * min(size.x, size.y), 1.0);
    let fromEdge = min(pixel.xy, size - pixel.xy);
    let mask = smootherstep(fromEdge.x / reach) * smootherstep(fromEdge.y / reach);
    rgb *= mask;
    a *= mask;
  }
  rgb = clamp(rgb, vec3f(0.0), vec3f(max(a, 0.0)));
  if (finish.paper.a > 0.5) {
    return vec4f(finish.paper.rgb * (1.0 - a) + rgb, 1.0);
  }
  return vec4f(rgb, a);
}
`,V=(e,t,r)=>Math.min(r,Math.max(t,e)),D=e=>{let t=V(e,0,1);return t*t*t*(t*(6*t-15)+10)},$=null,q=(e,t)=>{if("transparent"===e)return null;if("u"<typeof document||($||($=document.createElement("canvas").getContext("2d")),!$))return t;$.fillStyle="#000000",$.fillStyle=e;let r=$.fillStyle;if(r.startsWith("#")){let e=parseInt(r.slice(1),16);return[(e>>16&255)/255,(e>>8&255)/255,(255&e)/255]}let a=/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(r);return a?void 0!==a[4]&&0===Number(a[4])?null:[Number(a[1])/255,Number(a[2])/255,Number(a[3])/255]:t},B=()=>"u">typeof window&&(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches??!1),N=(e,t,r,a)=>{let o=Math.imul(e+0x9e3779b9,0x85ebca6b)^Math.imul(t+0x632be5ab,0xc2b2ae35);return o^=Math.imul(r+0x27d4eb2f,0x165667b1)^Math.imul(a+0x7f4a7c15,0x9e3779b1),(((o=Math.imul((o=Math.imul(o^o>>>15,0x2c1b3c6d))^o>>>12,0x297a2d39))^o>>>15)>>>0)/0x100000000},Y=(e,t,r,a,o)=>{let l,i,n;if(0===e){l=-1.32+2.64*r;let e=k[t];i=e[0]+(e[1]-e[0])*r+.1*Math.sin(r*L*.7+2.3*t)+.045*Math.sin(r*L*1.9+t),n=g[t]+.35*Math.sin(r*Math.PI*1.4+1.9*t)}else if(3===e){let e=r*L+.9*t+.5*Math.PI,a=I[t];l=Math.cos(e)*a[0],i=Math.sin(e)*a[1]-.02,n=1.1*g[t]-Math.sin(e)*(.5+.25*t)}else i=1.32-2.64*r,l=(1===e?-1:1)*(S[t]+.1*Math.sin(r*L*.6+1.3*t)+.03*Math.sin(r*L*2.1+t)-.08*(1-r)),n=g[t]+.3*Math.sin(r*Math.PI*1.2+t);return o[0]=l*a*n/4,o[1]=i*n/4,o[2]=4-n,o},j=(e,t)=>{let r,a=(r=t,()=>{let e=Math.imul((r=r+0x6d2b79f5|0)^r>>>15,1|r);return(((e=e+Math.imul(e^e>>>7,61|e)^e)^e>>>14)>>>0)/0x100000000}),o=[],l=0;for(let t=0;t<w;t+=1){let r=t===w-1?e-l:Math.round(e*x[t]);l+=r;for(let e=0;e<r;e+=1){let l=2*a()-1,i=a(),n=[];if(i<.55){let e=.17+.15*a();n.push([1,(a()-.5)*.08]),n.push([-.5-.25*a(),e*(.8+.4*a())]),n.push([-.5-.25*a(),-e*(.8+.4*a())])}else if(i<.8){let e=.2+.14*a();n.push([1,0]),n.push([(a()-.3)*.5,e]),n.push([-.55-.2*a(),(a()-.5)*.1]),n.push([(a()-.3)*.5,-e*(.8+.4*a())])}else{let e=.5>a()?4:5,t=.4+.3*a(),r=a()*L;for(let o=0;o<e;o+=1){let l=r+(o+(a()-.5)*.6)*L/e;n.push([Math.cos(l),Math.sin(l)*t])}}let s=n.length,c=0,f=0;for(let e of n)c+=e[0]/s,f+=e[1]/s;let p=[];for(let e=0;e<5;e+=1){let t=n[Math.min(e,s-1)];p.push(t[0]-c,t[1]-f)}o.push({level:t,phase:(e+a())/Math.max(r,1),lane:Math.sign(l)*Math.pow(Math.abs(l),.85),layer:Math.sqrt(-2*Math.log(Math.max(a(),1e-6)))*Math.cos(L*a()),size:.6+a()*a()*1.25,shape:p,sides:s,thickness:.06+.04*a(),yaw:(a()-.5)*.36,bank:(a()-.5)*.5,pitch:(a()-.5)*.24,tint:a(),drift:[a()*L,a()*L,a()*L],rate:[.3+.35*a(),.25+.35*a(),.3+.3*a()],flutter:[a()*L,.5+.5*a()],arrive:a(),sign:.5>a()?-1:1,slot:[a()*L,.06+.3*Math.sqrt(a()),a()-.5,.85>a()?1:-1],offset:[0,0,0],velocity:[0,0,0],tilt:0,tiltVelocity:0,flash:0,gather:0,joined:!1,position:[0,0,0],s:0})}}return o};function Q(e){let{shardColor:t="#896ABD",accentColor:r="#A855F7",backgroundColor:x="transparent",lightMode:k=!1,placement:S="full",material:I="glass",count:$=1300,shardSize:Q=1,spread:Z=1,twist:X=1,billow:H=1,speed:K=1,scale:G=1,depthOfField:W=.75,glow:U=.35,grain:J=.06,vignette:ee=.3,intro:et=!0,mouseInteraction:er=!0,mouseStrength:ea=.6,markers:eo="plus",pulseOnClick:el=!0,holdToGather:ei=!0,parallax:en=.5,paused:es=!1,dpr:ec=2,className:ef="",style:ep,onError:eh}=e,ed=(0,o.useRef)(null),em=(0,o.useRef)(eh);em.current=eh;let eu={shard:q(t,[.54,.42,.74])??[.54,.42,.74],accent:q(r,[.66,.33,.97])??[.66,.33,.97],paper:q(x,null),lightMode:k,placement:Math.max(0,m.indexOf(S)),material:u[I]??u.glass,count:Math.round(V($,100,6e3)),shardSize:V(Q,.2,4),spread:V(Z,0,3),twist:V(X,0,3),billow:V(H,0,3),speed:V(K,0,4),scale:V(G,.4,2.5),depthOfField:V(W,0,1),glow:V(U,0,2),grain:V(J,0,.5),vignette:V(ee,0,1),intro:et,mouseInteraction:er,mouseStrength:V(ea,0,1),markers:M[eo]??-1,pulseOnClick:el,holdToGather:ei,parallax:V(en,0,1),paused:es,dpr:Math.max(.5,ec)},ev=(0,o.useRef)(eu);return ev.current=eu,(0,o.useEffect)(()=>{let e=ed.current;if(!e)return;let t=document.createElement("canvas");t.className="absolute inset-0 block h-full w-full",e.appendChild(t);let r=!1,a=null,o=0,x=[],M=e=>{r||(r=!0,cancelAnimationFrame(o),a?.dispose(),a=null,em.current?.(e instanceof Error?e:Error(String(e))))};return(async()=>{if("u"<typeof navigator||!("gpu"in navigator))throw Error("WebGPU is not available");let k=await (0,l.Ts)({powerPreference:"high-performance"});if(a=k,r)return void k.dispose();x.push(k.onError(M));let S=navigator.gpu.getPreferredCanvasFormat(),I=()=>{let t=Math.min(window.devicePixelRatio||1,ev.current.dpr);return[Math.max(1,Math.round(e.clientWidth*t)),Math.max(1,Math.round(e.clientHeight*t))]},$=(0,i.MT)(k,t,{autoResize:!1,size:I(),format:S,alphaMode:"premultiplied"}),q=(0,n.j)(k,{minFilter:"linear",magFilter:"linear",addressModeU:"clamp-to-edge",addressModeV:"clamp-to-edge"}),Q=(0,s.a)(k,{size:$.size,format:"rgba16float"}),Z=e=>[Math.max(1,Math.round($.size[0]/2**(e+1))),Math.max(1,Math.round($.size[1]/2**(e+1)))],X=Array.from({length:4},(e,t)=>({main:(0,s.a)(k,{size:Z(t),format:"rgba16float"}),spare:(0,s.a)(k,{size:Z(t),format:"rgba16float"})})),H=(0,c.Sg)(k,{view:[1,1,1,0],eye:[0,0,4,3.1],forward:[0,0,-1,0],right:[1,0,0,0],up:[0,1,0,0],shard:[.54,.42,.74,.5],accent:[.66,.33,.97,0],marker:[0,1,4,4],surface:[7,0,0,2.4]}),K=0,G=null,W=new Float32Array(0),U=(0,f.$2)(k,{shader:E,vertices:6,cull:"none",depth:!1,blend:"premultiplied",label:"aero-shards-markers"}),J=e=>{e<=K&&G||(W=new Float32Array(8*(K=Math.max(e,512))),G=(0,p.IG)(k,W.byteLength,"read"),U.set({scene:H,markers:G}))};J(512);let ee=e=>[Math.max(1,Math.round($.size[0]*e)),Math.max(1,Math.round($.size[1]*e))],et=v.map((e,t)=>({scale:e,layer:(0,s.a)(k,{size:ee(e),format:"rgba16float",depth:"depth32float"}),shaded:(0,s.a)(k,{size:ee(e),format:"rgba16float"}),temp:(0,s.a)(k,{size:0===t?[1,1]:ee(e),format:"rgba16float"}),blurred:(0,s.a)(k,{size:0===t?[1,1]:ee(e),format:"rgba16float"}),softReady:0!==t})),er=g.map(()=>(0,c.Sg)(k,{view:[1,1,1,0],look:[.7,0,0,0]})),ea=g.map(()=>(0,c.Sg)(k,{texel:[0,0,0,0]})),eo=g.map(()=>(0,c.Sg)(k,{texel:[0,0,0,0]})),el=g.map(()=>(0,c.Sg)(k,{info:[1,0,0,0]})),ei=g.map(()=>(0,c.Sg)(k,{info:[0,0,0,0],more:[0,0,0,0]})),en=g.map((e,t)=>(0,f.$2)(k,{shader:_,entry:{fragment:"fs_solid"},vertices:6,cull:"none",depth:{write:!0,compare:"less"},label:`aero-shards-solid-${t}`})),es=g.map((e,t)=>(0,f.$2)(k,{shader:_,entry:{fragment:"fs_edge"},vertices:6,cull:"none",depth:{write:!1,compare:"less"},blend:"premultiplied",label:`aero-shards-edge-${t}`})),ec=g.map((e,t)=>et.map((e,r)=>({shadow:(0,h.QZ)(k,F,{label:`aero-shards-shadow-${t}-${r}`,set:{source:e.layer,depthMap:e.layer.depth,shadeInfo:ei[t]}}),blurX:(0,h.QZ)(k,A,{label:`aero-shards-depth-x-${t}-${r}`,set:{source:e.shaded,linearSampler:q,spreadInfo:ea[t]}}),blurY:(0,h.QZ)(k,A,{label:`aero-shards-depth-y-${t}-${r}`,set:{source:e.temp,linearSampler:q,spreadInfo:eo[t]}}),sharp:(0,h.QZ)(k,R,{label:`aero-shards-sharp-${t}-${r}`,blend:"premultiplied",set:{source:e.shaded,linearSampler:q,mixInfo:el[t]}}),soft:(0,h.QZ)(k,R,{label:`aero-shards-soft-${t}-${r}`,blend:"premultiplied",set:{source:e.blurred,linearSampler:q,mixInfo:el[t]}})}))),ef=0,ep=null,eh=new Float32Array(0),ed=new Float32Array(0),em=new Float32Array(0),eu=e=>{e<=ef&&ep||(eh=new Float32Array(24*(ef=Math.max(e,256))),ed=new Float32Array(24*ef),em=new Float32Array(ef),ep=(0,p.IG)(k,eh.byteLength,"read"),g.forEach((e,t)=>{en[t].set({scene:H,shards:ep,layerInfo:er[t]}),es[t].set({scene:H,shards:ep,layerInfo:er[t]})}))};eu(ev.current.count);let eg=X.map((e,t)=>{let r=0===t?Q:X[t-1].main,a=(0,c.Sg)(k,{texel:[0,0,0,0]}),o=(0,c.Sg)(k,{texel:[0,0,0,0]}),l=(0,c.Sg)(k,{texel:[0,0,0,0]});return{source:r,level:e,downParams:a,horizontalParams:o,verticalParams:l,down:(0,h.QZ)(k,0===t?O:C,{label:`aero-shards-down-${t}`,set:{source:r,linearSampler:q,bloom:a}}),horizontal:(0,h.QZ)(k,T,{label:`aero-shards-blur-x-${t}`,set:{source:e.main,linearSampler:q,bloom:o}}),vertical:(0,h.QZ)(k,T,{label:`aero-shards-blur-y-${t}`,set:{source:e.spare,linearSampler:q,bloom:l}})}}),ex=(0,c.Sg)(k,{info:[0,0,0,1],paper:[0,0,0,0],mode:[0,0,0,0]}),ey=(0,h.QZ)(k,P,{label:"aero-shards-finish",set:{sceneTexture:Q,linearSampler:q,bloom0:X[0].main,bloom1:X[1].main,bloom2:X[2].main,bloom3:X[3].main,finish:ex}});if(await Promise.all([...en.map(e=>e.compile(et[0].layer)),...es.map(e=>e.compile(et[0].layer)),...ec.flatMap(e=>e.flatMap((e,t)=>[e.shadow.compile(et[t].shaded),e.blurX.compile(et[t].temp),e.blurY.compile(et[t].blurred),e.sharp.compile(Q),e.soft.compile(Q)])),U.compile(Q),ey.compile({colors:[S]}),...eg.flatMap((e,t)=>[e.down.compile(X[t].main),e.horizontal.compile(X[t].spare),e.vertical.compile(X[t].main)])]),r)return;let eb=Array.from({length:w},()=>({position:new Float32Array(480),tangent:new Float32Array(480),across:new Float32Array(480),lift:new Float32Array(480),length:1})),ew=[0,0,0,0,0],eM=[0,0,0,0,0],ez=new Float32Array(483),ek=new Float32Array(161),eS=[0,0,0],eI="",eL={visible:!1,clock:0,last:0,travel:new Float64Array(w),roll:0,twist:0,drift:0,introAt:-1,weights:m.map((e,t)=>+(t===ev.current.placement)),weightVelocity:[0,0,0,0],shards:j(ev.current.count,1337),order:[],pointer:[.5,.5],inside:!1,presence:0,yaw:0,pitch:0,yawVelocity:0,pitchVelocity:0,pressAt:-1,pressPoint:null,holding:!1,hold:0,reach:0,gatherCenter:[0,0,0],rings:[],markerDrift:0,markerTarget:"",markerTotal:0,targets:new Map,quiet:0,seen:null},e_=()=>{let e=I();(e[0]!==$.size[0]||e[1]!==$.size[1])&&($.resize(e),Q.resize(e),et.forEach(e=>{e.layer.resize(ee(e.scale)),e.shaded.resize(ee(e.scale)),e.softReady&&(e.temp.resize(ee(e.scale)),e.blurred.resize(ee(e.scale)))}),X.forEach((e,t)=>{e.main.resize(Z(t)),e.spare.resize(Z(t))}),ec.forEach(e=>e.forEach((e,t)=>e.shadow.set({depthMap:et[t].layer.depth}))),eL.quiet=0)},eA=new ResizeObserver(e_);eA.observe(e),x.push(()=>eA.disconnect());let eF={eye:[0,0,4],forward:[0,0,-1],right:[1,0,0],up:[0,1,0],focal:1},eR=e=>{let t=Math.cos(eL.yaw),r=Math.sin(eL.yaw),a=Math.cos(eL.pitch),o=Math.sin(eL.pitch);eF.eye[0]=r*a*4,eF.eye[1]=4*o,eF.eye[2]=t*a*4,eF.forward[0]=-r*a,eF.forward[1]=-o,eF.forward[2]=-t*a;let l=Math.hypot(eF.forward[2],eF.forward[0])||1;eF.right[0]=-eF.forward[2]/l,eF.right[1]=0,eF.right[2]=eF.forward[0]/l,eF.up[0]=eF.right[1]*eF.forward[2]-eF.right[2]*eF.forward[1],eF.up[1]=eF.right[2]*eF.forward[0]-eF.right[0]*eF.forward[2],eF.up[2]=eF.right[0]*eF.forward[1]-eF.right[1]*eF.forward[0],eF.focal=.5*$.size[1]*4*e.scale},eE=[0,0,1],eO=(e,t)=>{let r=(e-.5)*$.size[0],a=(.5-t)*$.size[1];eE[0]=eF.forward[0]*eF.focal+eF.right[0]*r+eF.up[0]*a,eE[1]=eF.forward[1]*eF.focal+eF.right[1]*r+eF.up[1]*a,eE[2]=eF.forward[2]*eF.focal+eF.right[2]*r+eF.up[2]*a;let o=Math.hypot(eE[0],eE[1],eE[2])||1;return eE[0]/=o,eE[1]/=o,eE[2]/=o,eE},eC=t=>{if(o=requestAnimationFrame(eC),!eL.visible||document.hidden){eL.last=t;return}let r=ev.current,a=eL.last?Math.min((t-eL.last)/1e3,.05):0;eL.last=t;let l=B();eL.clock+=a,eL.introAt<0&&(eL.introAt=eL.clock),eL.shards.length!==r.count&&(eL.shards=j(r.count,1337),eL.order=[]);let i=!r.paused&&!l;if(i){for(let e=0;e<w;e+=1)eL.travel[e]=(eL.travel[e]+a*r.speed*.09/eb[e].length)%1;eL.roll+=a*r.speed*1,eL.twist+=a*r.speed*.08,eL.drift+=a*r.speed}let n=m.map((e,t)=>+(t===r.placement)),s=!1,c=Math.exp(-4*a);for(let e=0;e<4;e+=1){let t=eL.weights[e]-n[e],r=eL.weightVelocity[e]+4*t;eL.weights[e]=n[e]+(t+r*a)*c,eL.weightVelocity[e]=(eL.weightVelocity[e]-4*r*a)*c,Math.abs(eL.weights[e]-n[e])>5e-4&&(s=!0)}s||(eL.weights=n,eL.weightVelocity=[0,0,0,0]);let f=r.mouseInteraction&&eL.inside&&!l;eL.presence+=(!!f-eL.presence)*(1-Math.exp(-a/.25));let p=f?r.parallax:0,h=(eL.pointer[0]-.5)*p*.14,v=(eL.pointer[1]-.5)*p*.08;eL.yawVelocity+=(38*(h-eL.yaw)-11*eL.yawVelocity)*a,eL.pitchVelocity+=(38*(v-eL.pitch)-11*eL.pitchVelocity)*a,eL.yaw+=eL.yawVelocity*a,eL.pitch+=eL.pitchVelocity*a;let x=Math.abs(h-eL.yaw)+Math.abs(v-eL.pitch)>1e-4||Math.abs(eL.yawVelocity)+Math.abs(eL.pitchVelocity)>1e-4;if(eL.pressAt>=0&&eL.pressPoint&&r.holdToGather&&!l&&eL.clock-eL.pressAt>.18){if(!eL.holding){eL.holding=!0,eR(r),eO(eL.pressPoint[0],eL.pressPoint[1]);let e=3.1/Math.max(eE[0]*eF.forward[0]+eE[1]*eF.forward[1]+eE[2]*eF.forward[2],.2);eL.gatherCenter=[eF.eye[0]+eE[0]*e,eF.eye[1]+eE[1]*e,eF.eye[2]+eE[2]*e],eL.reach=0}eL.hold=Math.min(1,eL.hold+a/.5),eL.reach=Math.min(eL.reach+.5*a,.55);let e=(.22+eL.reach)/r.scale;for(let t of eL.shards){if(t.joined||t.level>2)continue;let r=t.position[0]-eL.gatherCenter[0],a=t.position[1]-eL.gatherCenter[1];r*r+a*a<e*e&&(t.joined=!0)}}else if(eL.hold>0&&(eL.hold=Math.max(0,eL.hold-a/.3),0===eL.hold))for(let e of eL.shards)e.joined=!1;for(let e of eL.rings)e.age+=a;eL.rings=eL.rings.filter(e=>e.age<2.6),i&&(eL.markerDrift+=a*r.speed*.045);let M=eL.shards.some(e=>e.flash>.01||Math.abs(e.tiltVelocity)>.01||Math.abs(e.tilt)>.01),S=s||x||M||eL.presence>.002||eL.rings.length>0||eL.hold>0||r.intro&&!l&&eL.clock-eL.introAt<3.9;eL.seen!==r||S||i?eL.quiet=0:eL.quiet+=1,eL.seen=r,eL.quiet>30||(e_(),((t,r,a)=>{eR(t);let o=eL.shards;eu(o.length),((t,r,a)=>{let o=$.size[0]/Math.max($.size[1],1),l=(e=>{let t=eL.weights[3]>.999,r=`${e.toFixed(4)}|${eL.weights.map(e=>e.toFixed(4)).join(",")}`;if(r===eI)return t;eI=r;for(let t=0;t<w;t+=1){let r=eb[t],a=0;for(let r=0;r<=160;r+=1){let o=r/160,l=0,i=0,n=0;for(let r=0;r<4;r+=1){let a=eL.weights[r];a<1e-4||(Y(r,t,o,e,eS),l+=eS[0]*a,i+=eS[1]*a,n+=eS[2]*a)}ez[3*r]=l,ez[3*r+1]=i,ez[3*r+2]=n,r>0&&(a+=Math.hypot(l-ez[3*r-3],i-ez[3*r-2],n-ez[3*r-1])),ek[r]=a}r.length=Math.max(a,.001);let o=0;for(let e=0;e<160;e+=1){let t=e/159*a;for(;o<159&&ek[o+1]<t;)o+=1;let l=Math.max(ek[o+1]-ek[o],1e-6),i=V((t-ek[o])/l,0,1);for(let t=0;t<3;t+=1)r.position[3*e+t]=ez[3*o+t]+(ez[3*o+3+t]-ez[3*o+t])*i}let l=0,i=1,n=0;for(let e=0;e<160;e+=1){let t=Math.max(0,e-1),a=Math.min(159,e+1),o=r.position[3*a]-r.position[3*t],s=r.position[3*a+1]-r.position[3*t+1],c=r.position[3*a+2]-r.position[3*t+2],f=Math.hypot(o,s,c)||1;o/=f,s/=f,c/=f,0===e&&(l=-s,i=o,n=0);let p=l*o+i*s+n*c,h=Math.hypot(l-=o*p,i-=s*p,n-=c*p)||1;l/=h,i/=h,n/=h,r.tangent[3*e]=o,r.tangent[3*e+1]=s,r.tangent[3*e+2]=c,r.across[3*e]=l,r.across[3*e+1]=i,r.across[3*e+2]=n,r.lift[3*e]=s*n-c*i,r.lift[3*e+1]=c*l-o*n,r.lift[3*e+2]=o*i-s*l}}return t})(o),i=t.intro&&!a,n=eL.introAt<0?0:eL.clock-eL.introAt,s=t.mouseInteraction&&!a?eL.presence*t.mouseStrength:0,c=0,f=0,p=0;s>.001&&(eO(eL.pointer[0],eL.pointer[1]),c=eE[0],f=eE[1],p=eE[2]);let h=Math.max(1,Math.ceil(r/(1/120))),d=r/Math.max(h,1),m=.5*$.size[1],u=eL.rings.map(e=>{let t=e.age/2.6;return{x:e.x,y:e.y,age:e.age,strength:(1-Math.exp(-e.age/.06))*(1-t)*(1-t)}}),v=(e,t,r,a)=>{let o=e-eF.eye[0],l=t-eF.eye[1],i=r-eF.eye[2],n=Math.max(o*eF.forward[0]+l*eF.forward[1]+i*eF.forward[2],.05);return a[0]=(o*eF.right[0]+l*eF.right[1]+i*eF.right[2])*eF.focal/n/m,a[1]=(o*eF.up[0]+l*eF.up[1]+i*eF.up[2])*eF.focal/n/m,n},x=(e,t,r)=>{let a=0;for(let o of u){let l=2.3*Math.max(0,o.age-.07*r),i=Math.hypot(e-o.x,t-o.y);a+=Math.exp(-((i-l)*(i-l))/.012)*o.strength}return a},M=[0,0],k=eL.shards,S=Math.min(1,t.twist);for(let e=0;e<k.length;e+=1){let a=k[e],o=a.level,m=eb[o],x=(a.phase+eL.travel[o])%1,b=1,z=0;if(i){let e=V((n-(.22*o+Math.max(0,x-.1)*(2.4-(w-1)*.22)+.15*a.arrive))/.9,0,1);b=D(e);let t=(1-e)*(1-e);x=l?x-.06*t:Math.max(0,x-.06*t),z=.9*t*a.sign}a.s=x;let I=(x%1+1)%1*159,_=Math.floor(I),A=Math.min(_+1,159),F=I-_,R=(e,t)=>e[3*_+t]+(e[3*A+t]-e[3*_+t])*F,E=R(m.position,0),O=R(m.position,1),C=R(m.position,2),T=R(m.tangent,0),P=R(m.tangent,1),$=R(m.tangent,2),q=R(m.across,0),B=R(m.across,1),N=R(m.across,2),Y=R(m.lift,0),j=R(m.lift,1),Q=R(m.lift,2),Z=t.twist*(x*L*.6+eL.twist+1.7*o),X=Math.cos(Z),H=Math.sin(Z),K=q*X+Y*H,G=B*X+j*H,W=N*X+Q*H,U=Y*X-q*H,J=j*X-B*H,ee=Q*X-N*H,et=g[o]/4,er=t.spread*(.15+.035*g[o])*(.8+.3*Math.sin(x*L*1.3+.8*o)),ea=a.lane*er,eo=.012*a.layer*et,el=l?1:D(x/.12)*D((1-x)/.12),ei=.16*t.billow*et*Math.sin(x*L*1.3-.5*eL.drift+1.1*o)*(.4+.6*el),en=.06*t.billow*et*Math.sin(x*L*.8-.35*eL.drift+2.4*o),es=.009*et,ec=eL.drift,ef=E+Y*ei+q*en+K*ea+U*eo+Math.sin(ec*a.rate[0]+a.drift[0])*es,ep=O+j*ei+B*en+G*ea+J*eo+Math.sin(ec*a.rate[1]+a.drift[1])*es,eh=C+Q*ei+N*en+W*ea+ee*eo+Math.sin(ec*a.rate[2]+a.drift[2])*es,eu=0,ev=0,eg=0,ex=0,ey=ef+a.offset[0],ew=ep+a.offset[1],eM=eh+a.offset[2];if(s>.001){let e=ey-eF.eye[0],r=ew-eF.eye[1],a=eM-eF.eye[2],o=e*c+r*f+a*p,l=e-c*o,i=r-f*o,n=a-p*o,h=Math.hypot(l,i,n),d=.24*et/t.scale,m=Math.exp(-(h*h)/(d*d));if(m>.002&&h>1e-5){let e=l/h,t=i/h,r=n/h,a=(e*T+t*P+r*$)*.7,o=s*m*9*et;eu+=(e-T*a)*o,ev+=(t-P*a)*o,eg+=(r-$*a)*o,ex+=s*m*1.1*(e*q+t*B+r*N)}}if(eL.hold>.001&&a.joined){let e=a.slot,o=e[0]+eL.clock*(.8/(.12+e[1]))*e[3],l=e[1]/t.scale,i=eL.gatherCenter[0]+Math.cos(o)*l,n=eL.gatherCenter[1]+Math.sin(o)*l*.75,s=eL.gatherCenter[2]+Math.sin(o)*l*.45+.3*e[2];a.gather+=(eL.hold-a.gather)*(1-Math.exp(-r/.3));let c=30*a.gather;eu+=(i-ey)*c,ev+=(n-ew)*c,eg+=(s-eM)*c,ex+=.6*a.gather*Math.sin(o)}else a.gather+=(0-a.gather)*(1-Math.exp(-r/.2));if(u.length)for(let e of(v(ey,ew,eM,M),u)){let t=2.3*Math.max(0,e.age-.07*o),r=M[0]-e.x,l=M[1]-e.y,i=Math.hypot(r,l),n=Math.exp(-((i-t)*(i-t))/.012)*e.strength;if(n>.01){a.flash=Math.max(a.flash,.75*n);let e=Math.max(i,.05);ex+=1.4*n*((eF.right[0]*r+eF.up[0]*l)/e*q+(eF.right[1]*r+eF.up[1]*l)/e*B+(eF.right[2]*r+eF.up[2]*l)/e*N);let t=2.2*n*et/Math.max(i,.05);eu+=(eF.right[0]*r+eF.up[0]*l)*t,ev+=(eF.right[1]*r+eF.up[1]*l)*t,eg+=(eF.right[2]*r+eF.up[2]*l)*t}}let ez=24*(1-.95*a.gather);for(let e=0;e<h;e+=1)a.velocity[0]+=(eu-ez*a.offset[0]-7.5*a.velocity[0])*d,a.velocity[1]+=(ev-ez*a.offset[1]-7.5*a.velocity[1])*d,a.velocity[2]+=(eg-ez*a.offset[2]-7.5*a.velocity[2])*d,a.offset[0]+=a.velocity[0]*d,a.offset[1]+=a.velocity[1]*d,a.offset[2]+=a.velocity[2]*d,a.tiltVelocity+=(90*(ex-a.tilt)-15*a.tiltVelocity)*d,a.tilt+=a.tiltVelocity*d;a.flash*=Math.exp(-r/.45);let ek=ef+a.offset[0],eS=ep+a.offset[1],eI=eh+a.offset[2];a.position[0]=ek,a.position[1]=eS,a.position[2]=eI;let e_=eF.eye[0]-ek,eA=eF.eye[1]-eS,eR=eF.eye[2]-eI,eE=Math.hypot(e_,eA,eR)||1;e_/=eE,eA/=eE,eR/=eE;let eO=T+.05*a.velocity[0],eC=P+.05*a.velocity[1],eT=$+.05*a.velocity[2],eP=eO*e_+eC*eA+eT*eR,eV=Math.hypot(eO-=e_*eP,eC-=eA*eP,eT-=eR*eP);eV<1e-4&&(eO=eF.right[0],eC=eF.right[1],eT=eF.right[2],eV=1),eO/=eV,eC/=eV;let eD=eA*(eT/=eV)-eR*eC,e$=eR*eO-e_*eT,eq=e_*eC-eA*eO,eB=a.yaw+.05*Math.sin(eL.clock*a.flutter[1]*.7+a.flutter[0]),eN=Math.cos(eB),eY=Math.sin(eB),ej=eO*eN+eD*eY,eQ=eC*eN+e$*eY,eZ=eT*eN+eq*eY,eX=eD*eN-eO*eY,eH=e$*eN-eC*eY,eK=eq*eN-eT*eY,eG=.8*S*Math.sin(Z)+.3*Math.sin(x*L*1.6-.55*eL.roll+.9*o+.7*a.lane),eW=.06*Math.sin(eL.clock*a.flutter[1]+a.flutter[0]),eU=+Math.tanh((eG+a.bank+eW+a.tilt+z)/1),eJ=Math.cos(eU),e0=Math.sin(eU),e1=e_*eJ+eX*e0,e2=eA*eJ+eH*e0,e3=eR*eJ+eK*e0,e5=a.pitch+.2*Math.sin(x*L*1.1-.4*eL.roll+2.1*o),e4=Math.cos(e5),e6=Math.sin(e5),e8=ej*e4+e1*e6,e7=eQ*e4+e2*e6,e9=eZ*e4+e3*e6,te=e1*e4-ej*e6,tt=e2*e4-eQ*e6,tr=e3*e4-eZ*e6,ta=ek-eF.eye[0],to=eS-eF.eye[1],tl=eI-eF.eye[2],ti=ta*eF.forward[0]+to*eF.forward[1]+tl*eF.forward[2];em[e]=ti;let tn=1-.45*a.lane*a.lane,ts=.062*t.shardSize*a.size*y[o]*b*Math.sqrt(el)*tn,tc=24*e;ed[tc]=ek,ed[tc+1]=eS,ed[tc+2]=eI,ed[tc+3]=ts>1e-5?ts:0,ed[tc+4]=e8,ed[tc+5]=e7,ed[tc+6]=e9,ed[tc+7]=a.thickness,ed[tc+8]=te,ed[tc+9]=tt,ed[tc+10]=tr,ed[tc+11]=a.tint;for(let e=0;e<10;e+=1)ed[tc+12+e]=a.shape[e];ed[tc+22]=a.sides,ed[tc+23]=a.flash}let I=0;for(let e=0;e<w;e+=1)ew[e]=0,eM[e]=0;if(t.markers>=0){let l=$.size[1]/Math.max(e.clientHeight,1),s=(eL.pointer[0]-.5)*2*o,c=(.5-eL.pointer[1])*2,f=t.mouseInteraction&&!a?eL.presence:0,p=eL.targets,h=new Map,d=1-Math.exp(-r/.12),y="",k=72;for(let e=w-1;e>=0;e-=1){eM[e]=I;let r=g[e],a=.42*Math.pow(r/4,.55),S=o*r/(4*t.scale)*1.12+a,L=r/(4*t.scale)*1.12+a,_=eL.markerDrift,A=z[e],F=Math.floor((_-S)/a-A[0]),R=Math.ceil((_+S)/a-A[0]),E=Math.floor(-L/a-A[1]),O=Math.ceil(L/a-A[1]),C=t.spread*(.15+.035*r)*1.4,T=eb[e].position;for(let t=F;t<=R;t+=1)for(let g=E;g<=O;g+=1){if(N(e,t,g,11)>.5)continue;let z=(t+A[0])*a-_,S=(g+A[1])*a,L=4-r,F=v(z,S,L,M);if(Math.abs(M[0])>1.05*o||Math.abs(M[1])>1.05)continue;let R=1/0;for(let e=0;e<160;e+=2){let t=z-T[3*e],r=S-T[3*e+1],a=L-T[3*e+2],o=t*t+r*r+a*a;o<R&&(R=o)}let E=Math.exp(-R/(C*C)),O=N(e,t,g,23),P=N(e,t,g,37),$=O<.07?.5+.5*Math.sin(eL.clock*(1.4+2.2*P)+40*P):0,q=Math.hypot(M[0]-s,M[1]-c)*m/l,B=`${e}:${t}:${g}`;e<=2&&f>.01&&q<k&&(k=q,y=B);let Y=B===eL.markerTarget?f*(1-D((q-30)/42)):0,j=p.get(B)??0,Q=j+(Y-j)*d;Q>.002&&h.set(B,Q);let Z=Math.max(D(($-.55)/.4),Q),X=0;u.length&&(X=x(M[0],M[1],e));let H=1;i&&(H=D((n-(.22*e+.35+V((M[0]/o+1)*.5,0,1)*(3.4-1.3-(w-1)*.22)))/.5));let G=b[e]*(1-.45*D((F-3)/10))*H;if(G<.002)continue;I>=K&&J(2*K);let U=8*I;W[U]=z,W[U+1]=S,W[U+2]=L,W[U+3]=G,W[U+4]=.42+.5*E+.9*$+1.3*Q+2.5*X,W[U+5]=Z,W[U+6]=1+.15*E+.3*$+.2*Q,W[U+7]=0,I+=1,ew[e]+=1}}eL.targets=h,eL.markerTarget=y}eL.markerTotal=I})(t,r,a),eL.order.length!==o.length&&(eL.order=o.map((e,t)=>t));let l=eL.order;for(let e=0;e<o.length;e+=1)em[e]+=100*o[e].level;for(let e=1;e<l.length;e+=1){let t=l[e],r=em[t],a=e-1;for(;a>=0&&em[l[a]]<r;)l[a+1]=l[a],a-=1;l[a+1]=t}let i=[0,0,0,0,0];for(let e=0;e<l.length;e+=1){let t=24*l[e],r=24*e;i[o[l[e]].level]+=1;for(let e=0;e<24;e+=1)eh[r+e]=ed[t+e]}ep?.write(eh.subarray(0,24*o.length)),eL.markerTotal>0&&G?.write(W.subarray(0,8*eL.markerTotal));let n=[0,0,0,0,0],s=0;for(let e=w-1;e>=0;e-=1)n[e]=s,s+=i[e];H.set({view:[$.size[0],$.size[1],eF.focal,eL.clock],eye:[eF.eye[0],eF.eye[1],eF.eye[2],3.1],forward:[eF.forward[0],eF.forward[1],eF.forward[2],t.depthOfField*$.size[1]*.03],right:[eF.right[0],eF.right[1],eF.right[2],.05*$.size[1]],up:[eF.up[0],eF.up[1],eF.up[2],+!!t.lightMode],shard:[...t.shard,0],accent:[...t.accent,0],surface:t.material,marker:[t.markers,$.size[1]/Math.max(e.clientHeight,1),4*($.size[1]/Math.max(e.clientHeight,1)),3.1]}),eg.forEach(e=>{let{downParams:t,horizontalParams:r,verticalParams:a,source:o,level:l}=e;t.set({texel:[.5/o.size[0],.5/o.size[1],.75,.5]}),r.set({texel:[1/l.main.size[0],0,0,0]}),a.set({texel:[0,1/l.main.size[1],0,0]})});let c=t.paper??[0,0,0],f=t.glow>.001&&!t.lightMode;ex.set({info:[t.grain,Math.floor(24*eL.clock),f?t.glow:0,1.3],paper:[c[0],c[1],c[2],+!!t.paper],mode:[+!!t.lightMode,t.vignette,0,0]});let p=t.depthOfField*$.size[1]*.012,h=.02*$.size[1],m=g.map((r,a)=>{let o=Math.min(p*Math.abs(1-2.75/r),h),l=+(o>=2.2),i=et[l],n=o>=.45;n&&!i.softReady&&(i.softReady=!0,i.temp.resize(ee(i.scale)),i.blurred.resize(ee(i.scale)));let s=i.layer.size;er[a].set({view:[s[0],s[1],eF.focal*(s[0]/$.size[0]),a],look:[t.lightMode?.5:.7,0,0,0]});let c=o*i.scale;ea[a].set({texel:[1/s[0],0,c,0]}),eo[a].set({texel:[0,1/s[1],c,0]}),el[a].set({info:[b[a],0,0,0]});let f=Math.max(.6,1.4*(s[0]/Math.max(e.clientWidth,1))),d=.62;return t.material===u.glass?d=0:t.lightMode&&(d=.32),ei[a].set({info:[.55*f,.85*f,d,0],more:[45e-5,0,0,0]}),{group:i,groupIndex:l,soft:n}});(0,d.Gt)(k,e=>{for(let t=w-1;t>=0;t-=1){let{group:r,groupIndex:a,soft:o}=m[t],l=ec[t][a];i[t]>0&&(e.pass({target:r.layer,clear:[0,0,0,0],clearDepth:1},e=>{e.draw(en[t],{instances:i[t],firstInstance:n[t]}),e.draw(es[t],{instances:i[t],firstInstance:n[t]})}),e.pass({target:r.shaded,clear:[0,0,0,0]},e=>e.draw(l.shadow)),o&&(e.pass({target:r.temp,clear:[0,0,0,0]},e=>e.draw(l.blurX)),e.pass({target:r.blurred,clear:[0,0,0,0]},e=>e.draw(l.blurY)))),e.pass({target:Q,clear:t===w-1&&[0,0,0,0]},e=>{ew[t]>0&&e.draw(U,{instances:ew[t],firstInstance:eM[t]}),i[t]>0&&e.draw(o?l.soft:l.sharp)})}eg.forEach((t,r)=>{let a=X[r];f?(e.pass({target:a.main,clear:[0,0,0,0]},e=>e.draw(t.down)),e.pass({target:a.spare,clear:[0,0,0,0]},e=>e.draw(t.horizontal)),e.pass({target:a.main,clear:[0,0,0,0]},e=>e.draw(t.vertical))):e.pass({target:a.main,clear:[0,0,0,0]},()=>{})}),e.pass({target:$,clear:[0,0,0,0]},e=>e.draw(ey))})})(r,a,l))},eT=t=>{let r=e.getBoundingClientRect();return{point:[(t.clientX-r.left)/Math.max(r.width,1),(t.clientY-r.top)/Math.max(r.height,1)],inside:t.clientX>=r.left&&t.clientX<=r.right&&t.clientY>=r.top&&t.clientY<=r.bottom}},eP=e=>{let t=eT(e);eL.inside=t.inside,t.inside&&(eL.pointer=t.point)},eV=()=>{eL.inside=!1},eD=e=>{let t=ev.current;if(0!==e.button||B()||!t.mouseInteraction||e.target instanceof Element&&e.target.closest('a, button, input, textarea, select, label, [role="button"]'))return;let r=eT(e);r.inside&&(eL.pointer=r.point,eL.pressAt=eL.clock,eL.pressPoint=r.point)},e$=()=>{let e=ev.current;if(!(eL.pressAt<0)){if(!eL.holding&&e.pulseOnClick&&eL.pressPoint){let e=$.size[0]/Math.max($.size[1],1);eL.rings.push({x:(2*eL.pressPoint[0]-1)*e,y:1-2*eL.pressPoint[1],age:0}),eL.rings.length>4&&eL.rings.shift()}if(eL.holding)for(let e of eL.shards)e.joined&&(e.tiltVelocity+=9*e.sign);eL.pressAt=-1,eL.holding=!1}};window.addEventListener("pointermove",eP,{passive:!0}),window.addEventListener("pointerdown",eD),window.addEventListener("pointerup",e$),window.addEventListener("pointercancel",e$),document.documentElement.addEventListener("pointerleave",eV),x.push(()=>{window.removeEventListener("pointermove",eP),window.removeEventListener("pointerdown",eD),window.removeEventListener("pointerup",e$),window.removeEventListener("pointercancel",e$),document.documentElement.removeEventListener("pointerleave",eV)});let eq=new IntersectionObserver(e=>{eL.visible=e.some(e=>e.isIntersecting)});eq.observe(e),x.push(()=>eq.disconnect()),o=requestAnimationFrame(eC)})().catch(M),()=>{r=!0,cancelAnimationFrame(o),x.forEach(e=>e()),a?.dispose(),t.remove()}},[]),(0,a.jsx)("div",{ref:ed,className:["relative h-full w-full overflow-hidden",ef].filter(Boolean).join(" "),style:ep})}r.d(t,{default:()=>Q})}}]);