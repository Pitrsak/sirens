/**
 * Small programs for the graphics card. Each one computes a pixel of the new picture: `f(x)` gets its
 * position and returns its colour.
 *
 * Positions are in a picture of 640 x 360 with row 0 at the top, however many pixels are really drawn.
 * Flow, Gradient, Glass and the liquid come from the Event Horizon studio.
 */

export const WIDTH = 640;
export const HEIGHT = 360;

export const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D image; // the picture so far
uniform sampler2D extra; // another one, if a program needs two
uniform sampler2D sound; // the spectrum, left = 40 Hz, right = 12 kHz
uniform vec4 a, b, c;
uniform vec4 hear;       // bass, mid, high, beat (0..1)
uniform vec3 pal[5];
uniform vec2 size;       // pixels of the target
uniform float scale;     // pixels of the target per one of 640 x 360
out vec4 color;

const vec2 S = vec2(${WIDTH}, ${HEIGHT});
const float TAU = 6.2831853;

vec3 at(vec2 p) { return texture(image, (p + 0.5) / S).rgb; }                 // between pixels
vec3 raw(vec2 p) { return texelFetch(image, ivec2(p), 0).rgb; }               // a pixel of the texture
vec3 px(vec2 p) { return raw((p + 0.5) * vec2(textureSize(image, 0)) / S); }  // a pixel of 640 x 360

// round coordinates: 0 in the middle, y = -1..1 from the top to the bottom
vec2 centred(vec2 x) { return (x + 0.5 - S * 0.5) / (S.y * 0.5); }
vec2 uvOf(vec2 p) { return p * S.y / S * 0.5 + 0.5; }
vec3 mirrored(vec2 uv) { return texture(image, 1.0 - abs(1.0 - mod(uv, 2.0))).rgb; }

float spectrum(float u) { return texture(sound, vec2(clamp(u, 0.0, 1.0) * 0.99 + 0.005, 0.5)).r; }
mat2 turn(float angle) { return mat2(cos(angle), -sin(angle), sin(angle), cos(angle)); }

// in linear light, so the colours between two stops stay bright
vec3 ramp(float x) {
  x = clamp(x, 0.0, 1.0) * 4.0;
  int i = min(int(x), 3);
  return pow(mix(pow(pal[i], vec3(2.2)), pow(pal[i + 1], vec3(2.2)), x - float(i)), vec3(1.0 / 2.2));
}
float pingPong(float t) { return 1.0 - abs(fract(t * 0.5) * 2.0 - 1.0); }

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

// 2D simplex noise, -1..1 (Ashima Arts, MIT License)
vec3 permute(vec3 x) { return mod((x * 34.0 + 1.0) * x, 289.0); }
float noise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m *= m;
  m *= m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 a0 = x - floor(x + 0.5);
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  return 130.0 * dot(m, vec3(a0.x * x0.x + h.x * x0.y, a0.yz * x12.xz + h.yz * x12.yw));
}
`;

const PICTURE = {
  add: "vec3 f(vec2 x) { return px(x); }",
  clip: "vec3 f(vec2 x) { return clamp(px(x), 0.0, 1.0); }",
  // a little noise, finer than one step of the screen's 256, hides stripes in smooth colours
  show: `vec3 f(vec2 x) {
    return px(vec2(x.x, S.y - 1.0 - x.y)) + (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  }`,
  copy: "vec3 f(vec2 x) { return texture(image, gl_FragCoord.xy / size).rgb; }",

  feedback: `vec3 f(vec2 x) { // a = turn and zoom, fade
    vec2 d = x - S / 2.0;
    vec2 p = S / 2.0 + vec2(a.x * d.x - a.y * d.y, a.y * d.x + a.x * d.y);
    bool inside = all(greaterThan(p, vec2(-0.5))) && all(lessThan(p, S - 0.5));
    return inside ? at(p) * a.z : vec3(0.0);
  }`,
  mirror: `vec3 f(vec2 x) { // a = left-right, top-bottom
    if (a.x > 0.5 && x.x + 0.5 >= S.x / 2.0) x.x = S.x - 1.0 - x.x;
    if (a.y > 0.5 && x.y + 0.5 >= S.y / 2.0) x.y = S.y - 1.0 - x.y;
    return px(x);
  }`,
  warp: `vec3 f(vec2 x) { // a = amount, waves, phase
    float waves = TAU * a.y;
    vec2 p = x + a.x * vec2(sin(waves * x.y / S.y + a.z), sin(waves * x.x / S.x + a.z * 1.3));
    return mirrored((p + 0.5) / S);
  }`,
  split: `vec3 f(vec2 x) { // a = shift
    float left = mod(x.x - a.x + 0.5, S.x) - 0.5, right = mod(x.x + a.x + 0.5, S.x) - 0.5;
    return vec3(px(vec2(left, x.y)).r, px(x).g, px(vec2(right, x.y)).b);
  }`,
  // a.xy = size of the small picture; averages the pixels under each of its own
  shrink: `vec3 f(vec2 x) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 64; i++) {
      vec2 part = (vec2(i % 8, i / 8) + 0.5) / 8.0;
      sum += at((x + part) / a.xy * S - 0.5);
    }
    return sum / 64.0;
  }`,
  blocks: "vec3 f(vec2 x) { return raw(max(floor(x * a.xy / S), 0.0)); }",
  smooth_: "vec3 f(vec2 x) { return at(min((x + 0.5) * a.xy, a.xy * S - 0.5) - 0.5); }",
  tint: `vec3 f(vec2 x) { // a = dark colour, amount; b = light colour
    vec3 col = px(x);
    float lum = clamp((col.r + col.g + col.b) / 3.0, 0.0, 1.0);
    return mix(col, mix(a.rgb, b.rgb, lum) * lum, a.w);
  }`,
  blur: `vec3 f(vec2 x) { // a = direction, sigma, strength; b = size of the picture
    vec3 sum = vec3(0.0);
    float weights = 0.0;
    int reach = int(ceil(a.z * 4.0));
    for (int i = -reach; i <= reach; i++) {
      float w = exp(-0.5 * float(i * i) / (a.z * a.z));
      vec2 p = x + float(i) * a.xy;
      p = b.xy - 1.0 - abs(b.xy - 1.0 - abs(p)); // reflect at the edges
      sum += w * raw(clamp(p, vec2(0.0), b.xy - 1.0));
      weights += w;
    }
    return sum / weights * a.w;
  }`,
};

const SOURCES = {
  // a = style, phase, reaction, brightness; b = zoom
  flow: `vec3 f(vec2 x) {
    int style = int(a.x);
    float t = a.y, react = a.z;
    vec2 p = centred(x) / b.x;
    float d = length(p);
    float ripple = sin(d * 8.0 - t * 3.0) * (0.12 + 0.5 * react) / (1.0 + d * 3.0);
    vec3 push = 0.5 * react * hear.xyz;
    vec3 c1 = pal[0], c2 = pal[1], c3 = pal[2], c4 = pal[3];
    vec3 w, col;
    if (style == 1) { // Drift
      w = 0.5 + 0.5 * vec3(sin(p.x * 1.5 + t + ripple), cos(p.y * 2.0 - t * 1.2 - ripple), sin(p.x + p.y + t * 0.7 + ripple));
    } else if (style == 2) { // Pulse
      w = 0.5 + 0.5 * vec3(sin(d * 4.0 - t * 2.0 + ripple), cos(d * 3.0 - t * 1.5 - ripple), sin(d * 5.0 - t * 2.5 + ripple));
    } else if (style == 3) { // Swirl
      float angle = atan(p.y, p.x);
      w = 0.5 + 0.5 * vec3(sin(angle * 3.0 + d * 4.0 - t * 1.5 + ripple), cos(angle * 2.0 - d * 3.0 + t * 1.2 - ripple),
        sin(angle * 4.0 + d * 5.0 - t * 2.0 + ripple));
    } else if (style == 4) { // Hyperfluid
      vec2 q = vec2(noise(p * 0.6 + vec2(t * 0.1, t * 0.2)), noise(p * 0.6 + 7.3 + vec2(-t * 0.15, t * 0.1)));
      vec2 r = vec2(noise(p * 0.7 + q * 0.9 + vec2(t * 0.2, 0.0)), noise(p * 0.7 + q * 0.9 + 3.1 - vec2(0.0, t * 0.15)));
      float n = noise(p * 0.8 + r * 1.1 + t * 0.2);
      w = smoothstep(-0.8, 0.8, vec3(q.x + ripple, r.y - ripple, n + ripple));
      col = mix(c2, c4, 0.5) * pow(1.0 - abs(n), 12.0) * (0.25 + 0.7 * react);
    } else if (style == 5) { // Caustics
      vec2 n = vec2(noise(p * 1.5 - t * 0.6 + ripple), noise(p * 2.0 + vec2(t * 0.9, -t * 0.7) - ripple));
      vec2 lines = pow(1.0 / (abs(n) * 20.0 + 1.0), vec2(2.0)) * (0.8 + 1.6 * react);
      return (mix(c1, c4 * 0.4, smoothstep(-1.0, 1.0, noise(p + t * 0.2))) + c2 * lines.x + c3 * lines.y) * a.w;
    } else if (style == 6) { // Geometric
      vec2 q = p * 3.0;
      q.x += noise(vec2(q.y * 0.6, t * 0.5)) * 1.5;
      q.y += noise(vec2(q.x * 0.6, t * 0.6)) * 1.5;
      float v = smoothstep(-0.5, 0.5, sin(q.x + ripple * 5.0) * cos(q.y - ripple * 5.0));
      w = vec3(v, 1.0 - v, smoothstep(-1.0, 1.0, noise(q * 0.4 - t * 0.2)));
    } else if (style == 7) { // Lava
      float y = p.y * 0.8 + t * 0.4;
      float blob = noise(vec2(p.x * 0.8, y)) + noise(vec2(p.x * 1.5 + t * 0.3, y * 1.6)) * 0.5 + 0.6 * react * hear.x;
      float body = smoothstep(-0.15, 0.25, blob + ripple);
      return mix(c1, mix(c2, mix(c3, c4, smoothstep(0.6, 1.2, blob)), smoothstep(0.0, 0.8, blob)), body) * a.w;
    } else { // Organic
      vec3 n = vec3(noise(p * 0.5 + vec2(t * 0.3, t * 0.2)), noise(p * 0.7 - vec2(t * 0.25, t * 0.35)),
        noise(p * 0.8 + vec2(t * 0.15, -t * 0.3)));
      w = 0.5 + 0.5 * vec3(sin(p.x * 1.5 + t * 0.8 + ripple + n.x * 2.5), cos(p.y * 2.0 - t * 0.9 - ripple + n.y * 3.0),
        sin(d * 2.0 + t * 0.5 + ripple + n.z * 2.5));
    }
    w = clamp(w + push * (w - 0.4), 0.0, 1.0);
    return (col + mix(mix(c1, c2, w.x), mix(c3, c4, w.y), w.z)) * a.w;
  }`,

  // One smooth field, bent and then coloured through the palette. Where the field is squeezed, all the
  // colours end up in a thin sharp line; the rest stays soft.
  // a = style, phase, reaction, brightness; b = warp, sharpness, cycles, angle; c = seed, shift
  gradient: `
  float crease(vec2 p, float angle, float offset, float bend, float w, float t, float seed) {
    vec2 q = turn(angle) * p;
    float s = q.y - offset - bend * q.x * q.x - 0.25 * noise(vec2(q.x * 0.45 + seed, t * 0.08 + seed));
    float along = q.x - 0.5 * sin(t * 0.13 + seed);
    return exp(-along * along * 0.3) * (tanh(clamp(s / w, -10.0, 10.0)) * 0.75 + 0.6 * exp(-s * s / (w * w * 6.0)));
  }
  float field(int style, vec2 p, float t) {
    float seed = c.x * 7.31, warp = b.x, angle = b.w;
    vec2 so = vec2(seed, seed * 0.61), d = vec2(cos(angle), sin(angle));
    float w = 0.5 * pow(0.02, b.y);
    float base = dot(p, d);
    if (style == 0) { // Fold: one deep crease and a soft dent
      vec2 q = p - vec2(-0.35 + 0.2 * sin(t * 0.1 + seed), -0.1 + 0.15 * cos(t * 0.12 + seed));
      return base * 0.5 + 1.4 * warp * crease(p, angle + 0.6, -0.15, 0.3, w, t, seed)
        - 0.9 * warp * exp(-dot(q, q) * 1.4) + 0.2 * noise(p * 0.5 + so + t * 0.05);
    }
    if (style == 1) { // Melt: slow blobs with inky rims
      vec2 q = p * 0.7;
      vec2 r = vec2(noise(q + so + t * 0.04), noise(q + so + 5.2 - t * 0.05));
      float v = noise(q * 1.1 + r * warp * 1.4 + vec2(t * 0.03, 0.0)) * 0.8 + noise(q * 0.5 - so + t * 0.02) * 0.4 + base * 0.3;
      float soft = mix(1.0, 0.08, b.y);
      return v / (soft + (1.0 - soft) * abs(v));
    }
    if (style == 2) { // Twist: two vortices turning against each other
      float R = mix(1.2, 0.35, b.y), spin = warp * (2.0 + 4.0 * b.y);
      vec2 c1 = vec2(-0.5 + 0.25 * sin(t * 0.11 + seed), 0.2 * cos(t * 0.09 + seed));
      vec2 c2 = vec2(0.55 + 0.2 * cos(t * 0.13 + seed), -0.15 + 0.2 * sin(t * 0.1));
      p = c1 + turn(spin * exp(-dot(p - c1, p - c1) / (R * R))) * (p - c1);
      p = c2 + turn(-spin * 0.8 * exp(-dot(p - c2, p - c2) / (R * R))) * (p - c2);
      return dot(p, d) * 0.6 + 0.2 * noise(p * 0.6 + so);
    }
    if (style == 3) { // Silk: folds next to each other
      float v = base * 0.45;
      for (int i = 0; i < 4; i++) {
        float n = float(i);
        v += warp * 0.45 * crease(p, angle + 1.3 + n * 0.12, (n - 1.5) * 0.45, 0.12, w, t, seed + n * 3.1);
      }
      return v;
    }
    if (style == 4) { // Lens: rings around a pinch
      vec2 r = p - vec2(0.25 * sin(t * 0.09 + seed), 0.2 * cos(t * 0.07 + seed));
      float len = length(r);
      float rr = len * (1.0 + 0.25 * noise(r / max(len, 1e-4) * 1.2 + so + t * 0.05));
      return base * 0.5 + warp * 1.5 / (1.0 + rr * rr / mix(0.6, 0.03, b.y)) + 0.15 * noise(p * 0.7 + so + t * 0.05);
    }
    // Drape: one broad soft bend
    return base * 0.55 + warp * 0.8 * noise(vec2(dot(p, vec2(-d.y, d.x)) * 0.35 + seed, t * 0.05))
      + warp * 0.5 * crease(p, angle + 1.57, 0.1, 0.05, mix(0.9, 0.08, b.y), t, seed);
  }
  vec3 f(vec2 x) {
    vec2 p = centred(x);
    p *= 1.0 - 0.12 * a.z * exp(-dot(p, p));
    return ramp(pingPong(field(int(a.x), p, a.y) * b.z * 0.5 + 0.5 + c.y)) * a.w;
  }`,

  // a = distance flown, twist, squareness, brightness; b = reaction, turn
  tunnel: `vec3 f(vec2 x) {
    vec2 p = centred(x);
    p -= 0.22 * vec2(sin(a.x * 0.13), cos(a.x * 0.17)) * (1.0 - smoothstep(0.0, 1.6, length(p)));
    float r = mix(length(p), max(abs(p.x), abs(p.y)), a.z);
    float depth = 0.7 / max(r, 0.02);
    vec2 cell = vec2((atan(p.y, p.x) / TAU + b.y + a.y * depth * 0.06) * 24.0, (depth + a.x) * 2.5);
    vec2 id = floor(cell), part = fract(cell);
    id.x = mod(id.x, 24.0);
    vec2 soft = clamp(vec2(24.0 / TAU / r, 2.5 * depth / r) * 2.0 / (S.y * scale), 0.0, 0.4); // a pixel in this cell
    vec2 box = smoothstep(0.06 - soft, 0.06 + soft, part) * smoothstep(0.06 - soft, 0.06 + soft, 1.0 - part);
    float level = spectrum(abs(id.x / 12.0 - 1.0));
    float lit = smoothstep(0.0, 0.25, level * (0.6 + 0.9 * b.x) - hash(id) * 0.62);
    float inside = box.x * box.y;
    vec3 tone = ramp(0.25 + 0.75 * pingPong(id.y * 0.11 + hash(id.yx) * 0.35));
    vec3 col = tone * (inside * (0.05 + 1.1 * lit) + (1.0 - inside) * 0.2);
    float fog = smoothstep(0.02, 0.55, r);
    return (col * fog + pal[3] * exp(-r * r * 22.0) * (0.25 + 1.2 * b.x)) * a.w;
  }`,

  // a = distance flown, height, sun, brightness; b = reaction
  landscape: `
  float ground(vec2 q) {
    float side = abs(q.x);
    if (side <= 0.5) return 0.0; // the road
    // sines instead of noise: this runs up to 72 times for every pixel
    float hill = 0.6 + 0.35 * sin(q.x * 1.3 + q.y * 0.63) * sin(q.y * 0.97 - q.x * 0.4) + 0.2 * sin(q.x * 2.9 - q.y * 1.7 + sin(q.y * 0.31) * 3.0);
    return a.y * smoothstep(0.5, 2.8, side) * hill * (0.35 + 1.9 * spectrum(side / 9.0) * (0.4 + 0.6 * b.x));
  }
  vec3 f(vec2 x) {
    vec2 p = centred(x);
    vec3 from = vec3(0.0, 1.05, 0.0), ray = normalize(vec3(p.x, -p.y - 0.12, 1.5));
    float t = 0.6, before = t;
    bool hit = false;
    for (int i = 0; i < 72 && t < 30.0; i++) {
      vec3 q = from + ray * t;
      if (q.y > a.y * 2.6 && ray.y >= 0.0) break;
      float above = q.y - ground(vec2(q.x, q.z + a.x));
      if (above < 0.0) { hit = true; break; }
      before = t;
      t += max(0.03 + 0.03 * t, above * 0.45); // far above the ground it can go faster
    }
    // sky
    vec2 q = p - vec2(0.0, -0.32);
    float r = length(q), R = 0.44 * (1.0 + 0.1 * b.x), edge = 2.0 / (S.y * scale);
    float gaps = smoothstep(-edge, edge, sin(q.y * 95.0) + 1.15 - 1.3 * max(0.0, q.y / R + 0.35));
    vec3 sun = ramp(0.75 - 0.4 * (q.y / R * 0.5 + 0.5)) * smoothstep(edge, -edge, r - R) * gaps;
    vec3 horizon = pal[2] * exp(-abs(p.y + 0.12) * 5.0) * (0.25 + 0.35 * b.x);
    vec3 halo = pal[2] * exp(-max(r - R, 0.0) * 4.0) * (0.12 + 0.4 * b.x) * a.z;
    float star = step(0.9975, hash(floor(x / 1.5))) * smoothstep(-0.1, -0.9, p.y) * (0.3 + hear.z);
    vec3 sky = sun * a.z + horizon + halo + star * (1.0 - step(r, R) * a.z);
    if (!hit) return sky * a.w;
    for (int i = 0; i < 5; i++) {
      float middle = 0.5 * (before + t);
      vec3 q3 = from + ray * middle;
      if (q3.y < ground(vec2(q3.x, q3.z + a.x))) t = middle; else before = middle;
    }
    vec3 spot = from + ray * t;
    vec2 grid = vec2(spot.x, spot.z + a.x) * 1.6;
    vec2 thick = vec2(0.02) + t * vec2(1.6, 2.4 + t * 0.35) / (S.y * scale) * 1.4;
    vec2 near = abs(fract(grid - 0.5) - 0.5);
    vec2 line = smoothstep(thick * 1.6, thick * 0.4, near) / (1.0 + thick * 6.0);
    float high = clamp(spot.y / (a.y * 1.6 + 0.01), 0.0, 1.0);
    vec3 col = pal[0] * 0.25 + ramp(0.35 + 0.6 * high) * (max(line.x, line.y) * (0.75 + 0.8 * b.x) + high * high * 0.35);
    float fog = exp(-t * t * 0.0045);
    return mix(horizon * 1.2, col, fog) * a.w;
  }`,

  // the ink of the fluid with a little light on it; a = brightness
  ink: `vec3 f(vec2 x) {
    vec2 uv = (x + 0.5) / S, e = 1.0 / vec2(textureSize(image, 0));
    vec3 ink = texture(image, uv).rgb;
    float top = max(ink.r, max(ink.g, ink.b));
    vec3 one = vec3(1.0);
    vec2 slope = vec2(dot(texture(image, uv + vec2(e.x, 0.0)).rgb - texture(image, uv - vec2(e.x, 0.0)).rgb, one),
      dot(texture(image, uv + vec2(0.0, e.y)).rgb - texture(image, uv - vec2(0.0, e.y)).rgb, one));
    vec3 n = normalize(vec3(-slope * 1.4, 1.0));
    float light = 0.8 + 0.5 * dot(n.xy, vec2(-0.6, -0.7));
    float shine = pow(max(dot(n, normalize(vec3(-0.45, -0.55, 0.9))), 0.0), 40.0) * smoothstep(0.1, 0.6, top) * 0.25;
    return (ink / max(top, 1e-4) * (1.0 - exp(-1.5 * top)) * light + shine) * a.x;
  }`,
};

const EFFECTS = {
  // Liquid metal: a ball of it, bent by the music. a = phase, radius, waves, glass; b = reaction, brightness
  orb: `
  float ball(vec3 q) {
    float t = a.x;
    float big = sin(2.6 * q.x + t) * sin(2.3 * q.y + t * 1.3) * sin(2.9 * q.z + t * 0.7);
    float fine = sin(7.0 * q.x - t * 1.7) * sin(6.3 * q.y + t) * sin(6.7 * q.z + t * 1.9);
    return length(q) - a.y * (1.0 + a.z * (big * (0.25 + 0.6 * b.x) + fine * (0.02 + 0.16 * hear.z * b.x)));
  }
  vec3 f(vec2 x) {
    vec2 p = centred(x);
    vec3 under = px(x);
    if (length(p) > a.y * 2.2 + 0.1) return under;
    vec3 ray = normalize(vec3(p, 3.0)), q = vec3(0.0, 0.0, -3.0);
    float nearest = 1e3, d;
    for (int i = 0; i < 56; i++) {
      d = ball(q);
      nearest = min(nearest, d);
      if (d < 0.002 || q.z > 2.0) break;
      q += ray * d * 0.62;
    }
    float cover = smoothstep(3.0 / (S.y * scale) + 0.002, 0.002, nearest);
    if (cover <= 0.0) return under;
    vec2 e = vec2(0.004, -0.004);
    vec3 n = normalize(e.xyy * ball(q + e.xyy) + e.yyx * ball(q + e.yyx) + e.yxy * ball(q + e.yxy) + e.xxx * ball(q + e.xxx));
    vec3 away = reflect(ray, n);
    float rim = pow(1.0 - max(dot(n, -ray), 0.0), 3.0);
    float bands = away.y * 1.3 + 0.35 * noise(away.xy * 1.3 + a.x * 0.15) + 0.2 * away.x;
    vec3 metal = ramp(pingPong(bands + 0.6)) * (0.35 + 0.85 * smoothstep(-0.9, 0.7, -away.y));
    float lamp = pow(max(dot(away, normalize(vec3(-0.5, -0.75, -0.5))), 0.0), 60.0)
      + 0.4 * pow(max(dot(away, normalize(vec3(0.8, 0.2, -0.4))), 0.0), 24.0);
    vec2 uv = uvOf(p);
    vec3 glass = vec3(mirrored(uv - n.xy * 0.22).r, mirrored(uv - n.xy * 0.24).g, mirrored(uv - n.xy * 0.26).b);
    vec3 col = mix(metal * b.y, glass * (1.05 - 0.4 * rim), a.w) + lamp * b.y + ramp(0.7) * rim * (0.35 + 0.6 * b.x) * b.y;
    return mix(under, col, cover);
  }`,

  // Light bent by gravity, followed step by step. The hole has radius 1, the disk goes from 2.2 to 9.
  // a = size, tilt, phase, disk brightness; b = reaction, roll
  hole: `vec3 f(vec2 x) {
    const float FAR = 16.0;
    vec2 p = turn(b.y) * centred(x);
    float zoom = a.x * FAR / 2.6;
    vec3 ahead = vec3(0.0, -sin(a.y), cos(a.y)), up = vec3(0.0, cos(a.y), sin(a.y)), right = vec3(1.0, 0.0, 0.0);
    vec3 q = -ahead * FAR, ray = normalize(ahead * zoom + right * p.x - up * p.y);
    vec3 turning = cross(q, ray);
    float h2 = dot(turning, turning);
    vec4 disk = vec4(0.0);
    bool inside = false;
    for (int i = 0; i < 110; i++) {
      float r2 = dot(q, q), r = sqrt(r2);
      if (r < 1.0) { inside = true; break; }
      if (r > FAR * 1.1 && dot(q, ray) > 0.0) break;
      float go = clamp(0.11 * r, 0.05, 2.0);
      ray -= 1.5 * h2 * q / (r2 * r2 * r) * go;
      vec3 next = q + ray * go;
      if (q.y * next.y < 0.0) {
        vec3 s = mix(q, next, q.y / (q.y - next.y));
        float rr = length(s.xz), u = (rr - 2.2) / 6.8;
        if (u > 0.0 && u < 1.0 && disk.a < 0.98) {
          float angle = atan(s.z, s.x) + a.z + 2.6 * log(rr);
          vec2 way = vec2(cos(angle), sin(angle));
          float streaks = 0.5 + 0.3 * noise(way * 1.3 + rr * 1.1) + 0.3 * noise(vec2(rr * 5.0, way.x * 1.5 + way.y));
          float dense = smoothstep(0.0, 0.06, u) * pow(1.0 - u, 1.4) * clamp(streaks, 0.0, 1.0);
          float side = dot(vec3(-s.z, 0.0, s.x) / rr, normalize(ray)); // the part flying towards us is brighter
          float glow = pow(1.0 - 0.5 * side * inversesqrt(rr * 0.45), 3.0);
          float level = spectrum(u * 0.9);
          vec3 tone = mix(ramp(0.85 - 0.6 * u), vec3(1.0), 0.45 * smoothstep(0.22, 0.0, u));
          disk.rgb += (1.0 - disk.a) * tone * dense * glow * a.w * (0.9 + b.x * (0.4 + 2.4 * level));
          disk.a += (1.0 - disk.a) * min(dense * 1.3, 0.95) * min(a.w * 2.0, 1.0);
        }
      }
      q = next;
    }
    vec3 behind = vec3(0.0);
    if (!inside && dot(q, q) > 9.0) {
      float forward = dot(ray, ahead);
      vec2 s = vec2(dot(ray, right), -dot(ray, up)) * zoom / max(abs(forward), 0.2);
      behind = mirrored(uvOf(s * turn(b.y))) * smoothstep(-0.6, 0.6, forward);
    }
    return behind * (1.0 - disk.a) + disk.rgb;
  }`,

  // a = type, count, refraction, rainbow; b = angle, wobble, frost, phase; c = reaction
  glass: `
  vec3 frosted(vec2 uv, float radius) {
    if (radius <= 0.0) return mirrored(uv);
    vec3 sum = vec3(0.0);
    float start = hash(gl_FragCoord.xy) * TAU;
    for (int i = 0; i < 10; i++) {
      float angle = start + float(i) * 2.39996;
      sum += mirrored(uv + radius * sqrt((float(i) + 0.5) / 10.0) * vec2(cos(angle) * S.y / S.x, sin(angle)));
    }
    return sum / 10.0;
  }
  vec3 f(vec2 x) {
    int type = int(a.x);
    vec2 p = centred(x), dir = vec2(0.0);
    float edge = 0.0; // 0 in the middle of a piece of glass, 1 at its border
    if (type == 2) { // Rings
      float r = length(p);
      float cell = fract((r + noise(p / max(r, 1e-3) * 1.5 + b.w) * b.y) * a.y * 0.28) - 0.5;
      edge = abs(cell) * 2.0;
      dir = p / max(r, 1e-3) * sign(cell) * pow(edge, 1.6);
    } else {
      mat2 spin = turn(b.x);
      vec2 q = spin * p;
      q += b.y * vec2(noise(vec2(q.y * 1.5, b.w)), noise(vec2(q.x * 1.5 + 13.7, b.w)));
      q *= a.y * 0.5 * S.y / S.x;
      if (type == 0) { // Slats
        float cell = fract(q.x) - 0.5;
        edge = abs(cell) * 2.0;
        dir.x = sign(cell) * pow(edge, 1.6);
      } else if (type == 1) { // Grid
        vec2 cell = fract(q) - 0.5, away = abs(cell) * 2.0;
        edge = max(away.x, away.y);
        dir = sign(cell) * pow(away, vec2(1.6));
      } else if (type == 3) { // Fluted
        dir.x = cos(q.x * TAU);
        edge = abs(sin(q.x * TAU)) * 0.8;
      } else { // Lenses, Honeycomb
        if (type == 4) {
          vec2 cell = fract(q) - 0.5;
          edge = length(cell) / 0.48;
          dir = cell / max(length(cell), 1e-4);
        } else {
          const vec2 H = vec2(1.0, 1.7320508);
          vec2 one = mod(q, H) - H * 0.5, two = mod(q - H * 0.5, H) - H * 0.5;
          vec2 cell = dot(one, one) < dot(two, two) ? one : two, away = abs(cell);
          edge = max(dot(away, H * 0.5), away.x) * 2.0;
          dir = cell / max(length(cell), 1e-4);
        }
        dir *= edge < 1.0 ? edge / max(sqrt(1.0 - edge * edge), 0.35) * 0.6 : 0.0;
        if (edge >= 1.0) edge = 0.0;
      }
      dir = dir * spin; // back from the turned space
    }
    // light bends most at the borders, as around a black hole; the colours part there too
    float rim = smoothstep(0.75, 1.0, edge);
    dir *= 1.0 + 2.0 * rim * rim * rim;
    vec2 uv = (x + 0.5) / S, move = dir * a.z * vec2(S.y / S.x, 1.0);
    float part = a.w * (0.25 + rim) * (1.0 + 2.0 * c.x);
    vec3 col = vec3(frosted(uv + move * (1.0 - part), b.z).r, frosted(uv + move, b.z).g, frosted(uv + move * (1.0 + part), b.z).b);
    float shine = pow(max(dot(normalize(vec3(dir * 1.6, 1.0)), normalize(vec3(-0.5, -0.6, 1.1))), 0.0), 30.0) * smoothstep(0.05, 0.3, length(dir));
    return col * (1.0 - 0.2 * edge * edge) + shine * (0.06 + 0.25 * c.x) * (0.3 + col);
  }`,

  // a = parts, angle, zoom, turn of the picture
  kaleidoscope: `vec3 f(vec2 x) {
    vec2 p = centred(x);
    float part = TAU / a.x;
    float angle = abs(mod(atan(p.y, p.x) + a.y, part) - part * 0.5);
    p = length(p) / a.z * vec2(cos(angle), sin(angle));
    return mirrored(uvOf(turn(a.w) * p));
  }`,

  // a = radius of up to four waves (below 0 = none); b = strength, width, shine
  shockwave: `vec3 f(vec2 x) {
    vec2 p = centred(x);
    float r = length(p), light = 0.0, move = 0.0;
    for (int i = 0; i < 4; i++) {
      if (a[i] < 0.0) continue;
      float d = (r - a[i]) / b.y;
      float wave = exp(-d * d) * max(0.0, 1.0 - a[i] / 2.6);
      move += d * wave;
      light += wave;
    }
    vec2 way = p / max(r, 1e-3) * move * b.x;
    vec3 col = vec3(mirrored(uvOf(p - way * 0.85)).r, mirrored(uvOf(p - way)).g, mirrored(uvOf(p - way * 1.15)).b);
    return col * (1.0 + 1.5 * light * b.z) + light * b.z * 0.06;
  }`,

  // the picture through the moving liquid; extra = where each spot came from; a = strength
  liquify: "vec3 f(vec2 x) { vec2 uv = (x + 0.5) / S; return mirrored(uv + texture(extra, uv).xy * a.x); }",

  // a = grain, vignette, contrast, time
  film: `vec3 f(vec2 x) {
    vec3 col = clamp(px(x), 0.0, 1.0);
    col = mix(col, col * col * (3.0 - 2.0 * col), a.z);
    col *= 1.0 - a.y * smoothstep(0.5, 2.1, length(centred(x)));
    float grain = hash(floor(x) + floor(a.w * 24.0) * vec2(13.1, 7.7)) - 0.5;
    return col + grain * a.x * (0.15 + sqrt(dot(col, vec3(0.333))));
  }`,
};

// A fluid that cannot be squeezed: pushes turn into swirls. Speeds are in cells per second.
const FLUID = {
  // a = place, radius; b = push, spin
  push: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size, r = (uv - a.xy) * vec2(S.x / S.y, 1.0);
    return vec3(texture(image, uv).xy + (b.xy + vec2(-r.y, r.x) / a.z * b.z) * exp(-dot(r, r) / (a.z * a.z)), 0.0);
  }`,
  // a = place, radius; b = colour
  drop: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size, r = (uv - a.xy) * vec2(S.x / S.y, 1.0);
    return texture(image, uv).rgb + b.rgb * exp(-dot(r, r) / (a.z * a.z));
  }`,
  curl: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size, e = 1.0 / size;
    return vec3(0.5 * (texture(image, uv + vec2(e.x, 0.0)).y - texture(image, uv - vec2(e.x, 0.0)).y
      - texture(image, uv + vec2(0.0, e.y)).x + texture(image, uv - vec2(0.0, e.y)).x), 0.0, 0.0);
  }`,
  // extra = curl; gives small swirls back what the coarse grid takes; a = strength * time
  swirl: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size, e = 1.0 / size;
    float L = texture(extra, uv - vec2(e.x, 0.0)).x, R = texture(extra, uv + vec2(e.x, 0.0)).x;
    float T = texture(extra, uv + vec2(0.0, e.y)).x, B = texture(extra, uv - vec2(0.0, e.y)).x;
    vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
    force *= texture(extra, uv).x * a.x / (length(force) + 0.0001);
    return vec3(clamp(texture(image, uv).xy + force * vec2(1.0, -1.0), -1000.0, 1000.0), 0.0);
  }`,
  divergence: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size, e = 1.0 / size, here = texture(image, uv).xy;
    float L = uv.x < e.x ? -here.x : texture(image, uv - vec2(e.x, 0.0)).x; // walls at the edges
    float R = uv.x > 1.0 - e.x ? -here.x : texture(image, uv + vec2(e.x, 0.0)).x;
    float B = uv.y < e.y ? -here.y : texture(image, uv - vec2(0.0, e.y)).y;
    float T = uv.y > 1.0 - e.y ? -here.y : texture(image, uv + vec2(0.0, e.y)).y;
    return vec3(0.5 * (R - L + T - B), 0.0, 0.0);
  }`,
  // extra = divergence; one step towards the right pressure; a = how much of the old one counts
  pressure: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size, e = 1.0 / size;
    float around = texture(image, uv - vec2(e.x, 0.0)).x + texture(image, uv + vec2(e.x, 0.0)).x
      + texture(image, uv - vec2(0.0, e.y)).x + texture(image, uv + vec2(0.0, e.y)).x;
    return vec3((around * a.x - texture(extra, uv).x) * 0.25, 0.0, 0.0);
  }`,
  // extra = pressure
  release: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size, e = 1.0 / size;
    return vec3(texture(image, uv).xy - vec2(texture(extra, uv + vec2(e.x, 0.0)).x - texture(extra, uv - vec2(e.x, 0.0)).x,
      texture(extra, uv + vec2(0.0, e.y)).x - texture(extra, uv - vec2(0.0, e.y)).x), 0.0);
  }`,
  // extra = speed; moves the image along with the fluid; a = time, what stays
  carry: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size;
    return texture(image, uv - a.x * texture(extra, uv).xy / vec2(textureSize(extra, 0))).rgb * a.y;
  }`,
  // extra = speed; the same for a map that remembers where each spot came from
  remember: `vec3 f(vec2 x) {
    vec2 uv = gl_FragCoord.xy / size, go = a.x * texture(extra, uv).xy / vec2(textureSize(extra, 0));
    return vec3((texture(image, uv - go).xy - go) * a.y, 0.0);
  }`,
};

const PROGRAMS = { ...PICTURE, ...SOURCES, ...EFFECTS, ...FLUID };
export type Program = keyof typeof PROGRAMS;

export const fragment = (name: Program) =>
  `${HEAD}${PROGRAMS[name]}\nvoid main() { color = vec4(f(gl_FragCoord.xy / scale - 0.5), 1.0); }`;

/** The cloud of points of the Swarm: every point computes its own place from its number. */
export const SWARM_VERTEX = `#version 300 es
precision highp float;
uniform sampler2D sound;
uniform vec4 a; // shape, phase, reaction, size
uniform vec4 b; // number of points, spread, brightness
uniform vec4 hear;
uniform vec3 pal[5];
uniform float scale;
out vec3 tone;
const float TAU = 6.2831853;

// three random numbers 0..1 for every point (PCG)
vec3 rnd3(uint n) {
  uvec3 v = uvec3(n, n + 7919u, n + 104729u) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v >> 8u) / 16777216.0;
}
float spectrum(float u) { return texture(sound, vec2(clamp(u, 0.0, 1.0) * 0.99 + 0.005, 0.5)).r; }
mat2 turn(float angle) { return mat2(cos(angle), -sin(angle), sin(angle), cos(angle)); }

void main() {
  float id = float(gl_VertexID), n = (id + 0.5) / b.x, t = a.y;
  vec3 r = rnd3(uint(gl_VertexID)), r2 = rnd3(uint(gl_VertexID) + 500000u);
  vec3 loose = (r - 0.5) * b.y;
  vec3 q;
  float shade, tilt = 0.35;
  int shape = int(a.x);
  if (shape == 0) { // Sphere: the low tones around its middle, the high ones at the poles
    float y = 1.0 - 2.0 * n, angle = id * 2.39996323;
    q = vec3(cos(angle) * sqrt(1.0 - y * y), y, sin(angle) * sqrt(1.0 - y * y));
    float level = spectrum(abs(y));
    float waves = sin(q.x * 4.0 + t * 2.0) * sin(q.y * 5.0 - t * 1.6) * sin(q.z * 4.0 + t);
    q *= 0.62 + 0.1 * waves + a.z * (0.42 * level * r.x + 0.1 * hear.x);
    q += loose * 0.25;
    shade = 0.25 + 0.5 * level + 0.35 * r.y;
  } else if (shape == 1) { // Galaxy
    bool core = r2.y < 0.22;
    float far = core ? 0.34 * r.x * r.x : 0.12 + pow(r.x, 0.7) * 1.3;
    float angle = floor(r.y * 3.0) * TAU / 3.0 + far * 3.4 + (core ? r.z * TAU : pow(r.z, 2.2) * sign(r2.z - 0.5) * (0.65 + 1.6 * b.y));
    float level = spectrum(far / 1.4);
    q = vec3(cos(angle) * far, (r2.x - 0.5) * (0.3 * exp(-far * 5.0) + 0.05 + a.z * level * (core ? 0.15 : 0.5)), sin(angle) * far);
    q += loose * 0.12;
    shade = 0.95 - 0.65 * far / 1.35 + 0.25 * level * a.z;
    tilt = 0.75;
  } else if (shape == 2) { // Knot
    float u = n * TAU, w = 0.55 + 0.22 * cos(3.0 * u);
    float level = spectrum(abs(fract(n * 3.0) * 2.0 - 1.0));
    q = vec3(cos(2.0 * u) * w, 0.3 * sin(3.0 * u), sin(2.0 * u) * w) * 1.25;
    q += normalize(r - 0.5) * (0.03 + 0.12 * b.y + 0.3 * a.z * level) * sqrt(r.y);
    shade = 0.2 + 0.6 * abs(fract(n * 2.0 + t * 0.1) * 2.0 - 1.0) + 0.2 * level;
  } else { // Sea
    vec2 g = vec2(r.x, r.y) * 2.0 - 1.0;
    float level = spectrum(abs(g.x));
    q = vec3(g.x * 1.9, 0.0, g.y * 1.5);
    q.y = 0.35 - 0.12 * sin(q.x * 3.0 + t * 1.5) * cos(q.z * 3.5 - t) - a.z * level * 0.7 * (0.6 + 0.4 * sin(q.z * 6.0 + t * 3.0));
    q += loose * 0.08;
    shade = 0.45 + 0.6 * level;
    tilt = 0.5;
  }
  if (shape < 3) q.xz = turn(t * 0.5) * q.xz; else q.xz = turn(0.35 * sin(t * 0.2)) * q.xz;
  q.yz = turn(-tilt - 0.12 * sin(t * 0.3)) * q.yz; // seen a little from above
  float away = q.z + 2.6;
  gl_Position = vec4(q.xy * vec2(9.0 / 16.0, 1.0) * 2.4 / away, 0.0, 1.0);
  gl_PointSize = max(1.0, a.w * scale * (0.6 + 0.8 * r.z) * 2.6 / away);
  shade = clamp(shade, 0.0, 1.0) * 4.0;
  int i = min(int(shade), 3);
  tone = mix(pal[i], pal[i + 1], shade - float(i)) * b.z * clamp(2.0 - 0.45 * away, 0.25, 1.2) * (0.6 + 0.6 * r2.x);
}`;

export const SWARM_FRAGMENT = `#version 300 es
precision highp float;
in vec3 tone;
out vec4 color;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  color = vec4(tone * exp(-3.0 * dot(d, d)) * step(dot(d, d), 1.0), 1.0);
}`;
