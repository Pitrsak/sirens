/**
 * The picture that reacts to music, made of layers from top to bottom like the blocks of a sound.
 * Shapes are drawn on a small canvas and added to the picture; effects are shaders on the GPU.
 *
 * Every frame starts from the last one when there is a Feedback layer, otherwise from black.
 * Glow is only added to what is shown, not to what is remembered, or everything would turn white.
 */

import { REACT } from "./catalog";
import type { Analyzer } from "./analyzer";
import type { Layer, Values } from "./song";

export const WIDTH = 640;
export const HEIGHT = 360;
const SPECTRUM_POINTS = 96;
const BEAT_RISE = 1.25; // a beat = bass at least 25 % over its average
const BEAT_GAP = 0.18; // shortest time between two beats (s)
const BEAT_FALL = 0.85; // what is left of a beat after one frame
const MAX_PARTICLES = 800;
const TAU = 2 * Math.PI;

/** What the layers know about the sound of one frame, all 0..1. */
export class Features {
  level = 0;
  bass = 0;
  mid = 0;
  high = 0;
  beat = 0;
  wave: Float32Array = new Float32Array(512);
  readonly spectrum = new Float32Array(SPECTRUM_POINTS);
  time = 0;
  private average = 0;
  private lastBeat = -1;

  update(analyzer: Analyzer, dt: number) {
    this.time += dt;
    [this.bass, this.mid, this.high] = analyzer.bands();
    this.level = Math.min(1, Math.max(0, (analyzer.peakDb() + 60) / 60));
    this.wave = analyzer.scope();
    for (let i = 0; i < SPECTRUM_POINTS; i++) this.spectrum[i] = analyzer.at(40 * 300 ** (i / (SPECTRUM_POINTS - 1)));
    if (this.bass > this.average * BEAT_RISE + 0.05 && this.time - this.lastBeat > BEAT_GAP) {
      this.beat = 1;
      this.lastBeat = this.time;
    } else {
      this.beat *= BEAT_FALL;
    }
    this.average = 0.9 * this.average + 0.1 * this.bass;
  }

  /** How strongly a layer reacts, 0..2. */
  drive(values: Values): number {
    const source = REACT[Math.round(values["React to"])];
    const signal = { Level: this.level, Bass: this.bass, Mid: this.mid, High: this.high, Beat: this.beat }[source] ?? 0;
    return signal * values.Reaction;
  }
}

function hsv(hue: number, s: number, v: number): [number, number, number] {
  const part = (n: number) => {
    const k = (n + hue / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [part(5), part(3), part(1)];
}

const css = (rgb: number[], brightness = 1) => `rgb(${rgb.map((c) => c * 255 * brightness).join(" ")})`;
const colour = (v: Values, shift = 0) => hsv((v.Color + shift) % 360, 0.7, v.Brightness);

// --- shapes, drawn on a 2D canvas ---

interface Particle {
  x: number;
  y: number;
  dx: number;
  dy: number;
  life: number;
}
type Pen = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
type Shape = (g: Pen, v: Values, f: Features, particles: Particle[]) => void;

// positions are pixels, and the middle of a pixel is at .5
function polyline(g: Pen, points: [number, number][], closed: boolean, v: Values) {
  g.beginPath();
  for (const [x, y] of points) g.lineTo(Math.trunc(x) + 0.5, Math.trunc(y) + 0.5);
  if (closed) g.closePath();
  g.strokeStyle = css(colour(v));
  const width = Math.round(v.Line);
  g.lineWidth = width > 1 ? width + 1.5 : 1.3; // as thick as OpenCV draws it
  g.lineJoin = g.lineCap = "round";
  g.stroke();
}

function dot(g: Pen, x: number, y: number, radius: number, fill: string) {
  g.beginPath();
  g.arc(Math.trunc(x) + 0.5, Math.trunc(y) + 0.5, Math.trunc(radius) + 0.5, 0, TAU);
  g.fillStyle = fill;
  g.fill();
}

const SHAPES: Record<string, Shape> = {
  Ring(g, v, f) {
    const levels = [...f.spectrum, ...[...f.spectrum].reverse()]; // the left half mirrors the right one
    const size = v.Size * (1 + 0.5 * f.drive(v));
    polyline(g, levels.map((level, i) => {
      const angle = (i / levels.length) * TAU - Math.PI / 2;
      const radius = HEIGHT * (size + 0.25 * v.Spectrum * level);
      return [WIDTH / 2 + radius * Math.cos(angle), HEIGHT / 2 + radius * Math.sin(angle)];
    }), true, v);
  },

  Wave(g, v, f) {
    const height = HEIGHT * v.Height * (1 + f.drive(v));
    polyline(g, Array.from(f.wave, (s, i) =>
      [(i / (f.wave.length - 1)) * (WIDTH - 1), HEIGHT * v.Position - s * height]), false, v);
  },

  Bars(g, v, f) {
    const count = Math.round(v.Count);
    const width = WIDTH / count;
    const scale = HEIGHT * v.Height * (1 + f.drive(v));
    for (let i = 0; i < count; i++) {
      const h = f.spectrum[Math.floor((i * (SPECTRUM_POINTS - 1)) / (count - 1))] * scale;
      const x0 = Math.trunc(i * width + 1);
      const x1 = Math.trunc((i + 1) * width - 1);
      const [y0, y1] = v.Place < 0.5 ? [HEIGHT - h, HEIGHT] : [HEIGHT / 2 - h / 2, HEIGHT / 2 + h / 2];
      g.fillStyle = css(colour(v, (i / count) * 60));
      g.fillRect(x0, Math.trunc(y0), x1 - x0 + 1, Math.trunc(y1) - Math.trunc(y0) + 1);
    }
  },

  Particles(g, v, f, particles) {
    const drive = v["React to"] >= 1 ? f.drive(v) : 0.5; // without a reaction a steady stream
    const born = Math.min(Math.trunc(v.Amount * 40 * drive), MAX_PARTICLES - particles.length);
    for (let i = 0; i < born; i++) {
      const angle = Math.random() * TAU;
      const speed = (0.3 + 0.7 * Math.random()) * v.Speed;
      particles.push({
        x: WIDTH / 2, y: HEIGHT / 2, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed, life: 1,
      });
    }
    const rgb = colour(v);
    let alive = 0;
    for (const p of particles) {
      p.x += p.dx;
      p.y += p.dy;
      p.life *= v.Life;
      if (p.life <= 0.05) continue;
      particles[alive++] = p;
      dot(g, p.x, p.y, Math.round(v.Size), css(rgb, p.life));
    }
    particles.length = alive;
  },

  Orbit(g, v, f) {
    const count = Math.round(v.Count);
    const drive = f.drive(v);
    const radius = v.Radius * HEIGHT * (1 + 0.5 * drive);
    for (let i = 0; i < count; i++) {
      const angle = f.time * v.Speed * TAU + (i * TAU) / count;
      dot(g, WIDTH / 2 + radius * Math.cos(angle), HEIGHT / 2 + radius * Math.sin(angle),
        v.Size * (1 + drive), css(colour(v, i * 15)));
    }
  },
};

// --- effects, small programs for the GPU ---

// `x` is the pixel being computed, row 0 is the top. `at` reads the picture anywhere, `px` one pixel.
const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D image;
uniform vec4 a, b;
out vec4 color;
const vec2 S = vec2(${WIDTH}, ${HEIGHT});
vec3 at(vec2 p) { return texture(image, (p + 0.5) / S).rgb; }
vec3 px(vec2 p) { return texelFetch(image, ivec2(p), 0).rgb; }
`;
const PROGRAMS = {
  add: "vec3 f(vec2 x) { return px(x); }",
  clip: "vec3 f(vec2 x) { return clamp(px(x), 0.0, 1.0); }",
  show: "vec3 f(vec2 x) { return px(vec2(x.x, S.y - 1.0 - x.y)); }",
  feedback: `vec3 f(vec2 x) { // a = turn and zoom, fade
    vec2 d = x - S / 2.0;
    vec2 p = S / 2.0 + vec2(a.x * d.x - a.y * d.y, a.y * d.x + a.x * d.y);
    bool inside = all(greaterThan(p, vec2(-0.5))) && all(lessThan(p, S - 0.5));
    return inside ? at(p) * a.z : vec3(0.0);
  }`,
  mirror: `vec3 f(vec2 x) { // a = left-right, top-bottom
    if (a.x > 0.5 && x.x >= S.x / 2.0) x.x = S.x - 1.0 - x.x;
    if (a.y > 0.5 && x.y >= S.y / 2.0) x.y = S.y - 1.0 - x.y;
    return px(x);
  }`,
  warp: `vec3 f(vec2 x) { // a = amount, waves, phase
    float turn = 6.2831853 * a.y;
    vec2 p = x + a.x * vec2(sin(turn * x.y / S.y + a.z), sin(turn * x.x / S.x + a.z * 1.3));
    vec2 u = mod((p + 0.5) / S, 2.0);
    return texture(image, 1.0 - abs(1.0 - u)).rgb;
  }`,
  split: `vec3 f(vec2 x) { // a = shift
    return vec3(px(vec2(mod(x.x - a.x, S.x), x.y)).r, px(x).g, px(vec2(mod(x.x + a.x, S.x), x.y)).b);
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
  blocks: "vec3 f(vec2 x) { return px(floor(x * a.xy / S)); }",
  smooth_: "vec3 f(vec2 x) { return at(min((x + 0.5) * a.xy, a.xy * S - 0.5) - 0.5); }",
  tint: `vec3 f(vec2 x) { // a = dark colour, amount; b = light colour
    vec3 c = px(x);
    float lum = clamp((c.r + c.g + c.b) / 3.0, 0.0, 1.0);
    return mix(c, mix(a.rgb, b.rgb, lum) * lum, a.w);
  }`,
  blur: `vec3 f(vec2 x) { // a = direction, sigma, strength; b = size of the picture
    vec3 sum = vec3(0.0);
    float weights = 0.0;
    int reach = int(ceil(a.z * 4.0));
    for (int i = -reach; i <= reach; i++) {
      float w = exp(-0.5 * float(i * i) / (a.z * a.z));
      vec2 p = x + float(i) * a.xy;
      p = b.xy - 1.0 - abs(b.xy - 1.0 - abs(p)); // reflect at the edges
      sum += w * px(clamp(p, vec2(0.0), b.xy - 1.0));
      weights += w;
    }
    return sum / weights * a.w;
  }`,
};
type Program = keyof typeof PROGRAMS;
type Vec = [number, number?, number?, number?];
interface Target {
  texture: WebGLTexture;
  frame: WebGLFramebuffer;
}

export class Painter {
  readonly features = new Features();
  private readonly gl: WebGL2RenderingContext | null;
  private readonly programs = new Map<Program, { program: WebGLProgram; a: WebGLUniformLocation | null; b: WebGLUniformLocation | null }>();
  private readonly pen: Pen;
  private shape: WebGLTexture | null = null;
  // the picture and a spare one for effects, what is remembered, the glow, two for blurring
  private targets: Target[] = [];
  private readonly particles = new Map<number, Particle[]>();

  constructor(readonly canvas: HTMLCanvasElement) {
    [canvas.width, canvas.height] = [WIDTH, HEIGHT];
    const small = document.createElement("canvas");
    [small.width, small.height] = [WIDTH, HEIGHT];
    this.pen = small.getContext("2d", { alpha: false })!;
    this.gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
    if (!this.gl) return;
    this.setup();
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => this.setup());
  }

  private setup() {
    const gl = this.gl!;
    // 16-bit colours keep long trails smooth; 8 bits work too
    const float = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
    const texture = (deep: boolean) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, deep ? gl.RGBA16F : gl.RGBA8, WIDTH, HEIGHT);
      for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.LINEAR);
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.programs.clear();
    this.shape = texture(false);
    this.targets = Array.from({ length: 6 }, () => {
      const target = { texture: texture(!!float), frame: gl.createFramebuffer()! };
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return target;
    });
    gl.bindVertexArray(gl.createVertexArray());
    gl.blendFunc(gl.ONE, gl.ONE);
  }

  private program(name: Program) {
    const known = this.programs.get(name);
    if (known) return known;
    const gl = this.gl!;
    const program = gl.createProgram();
    const sources = [
      [gl.VERTEX_SHADER, "#version 300 es\nvoid main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }"],
      [gl.FRAGMENT_SHADER, `${HEAD}${PROGRAMS[name]}\nvoid main() { color = vec4(f(floor(gl_FragCoord.xy)), 1.0); }`],
    ] as const;
    for (const [type, source] of sources) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs = gl.getAttachedShaders(program)!.map((s) => gl.getShaderInfoLog(s));
      throw new Error(`Shader ${name}: ${logs.join(" ")}`);
    }
    const made = { program, a: gl.getUniformLocation(program, "a"), b: gl.getUniformLocation(program, "b") };
    this.programs.set(name, made);
    return made;
  }

  /** Runs a program over `to` (null = the screen), or over its corner of the given size. */
  private run(name: Program, from: WebGLTexture, to: Target | null, options: { a?: Vec; b?: Vec; add?: boolean; size?: [number, number] } = {}) {
    const gl = this.gl!;
    const { program, a, b } = this.program(name);
    const full = (v: Vec = [0]) => [0, 1, 2, 3].map((i) => v[i] ?? 0);
    gl.useProgram(program);
    gl.uniform4fv(a, full(options.a));
    gl.uniform4fv(b, full(options.b));
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.frame ?? null);
    gl.viewport(0, 0, ...(options.size ?? [WIDTH, HEIGHT]));
    if (options.add) gl.enable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  render(layers: Layer[], analyzer: Analyzer, dt: number) {
    const { gl, features: f, pen } = this;
    f.update(analyzer, dt);
    if (!gl || gl.isContextLost()) return;
    const active = layers.filter((layer) => layer.enabled);
    for (const id of this.particles.keys()) if (!layers.some((layer) => layer.id === id)) this.particles.delete(id);

    const [, , memory, halo, small, small2] = this.targets;
    let [picture, spare] = this.targets;
    const clear = (target: Target) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.clear(gl.COLOR_BUFFER_BIT);
    };
    const effect = (name: Program, a: Vec, b?: Vec) => {
      this.run(name, picture.texture, spare, { a, b });
      [picture, spare] = [spare, picture];
    };
    clear(halo);
    if (active.some(({ layer }) => layer === "Feedback")) this.run("add", memory.texture, picture);
    else clear(picture);

    for (const { id, layer, values: v } of active) {
      if (layer in SHAPES) {
        pen.fillStyle = "#000";
        pen.fillRect(0, 0, WIDTH, HEIGHT);
        if (!this.particles.has(id)) this.particles.set(id, []);
        SHAPES[layer](pen, v, f, this.particles.get(id)!);
        gl.bindTexture(gl.TEXTURE_2D, this.shape);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, pen.canvas as HTMLCanvasElement);
        this.run("add", this.shape!, picture, { add: true });
        continue;
      }
      switch (layer) {
        case "Feedback": {
          const zoom = v.Zoom + 0.05 * f.drive(v);
          const turn = (v.Spin * Math.PI) / 180;
          effect("feedback", [Math.cos(turn) / zoom, Math.sin(turn) / zoom, v.Fade]);
          break;
        }
        case "Mirror": {
          const mode = Math.round(v.Mode);
          effect("mirror", [mode !== 1 ? 1 : 0, mode !== 0 ? 1 : 0]);
          break;
        }
        case "Warp":
          effect("warp", [v.Amount * (1 + f.drive(v)), v.Waves, f.time * v.Speed]);
          break;
        case "RGB Split":
          effect("split", [Math.trunc(v.Shift * (1 + 2 * f.drive(v)))]);
          break;
        case "Pixelate": {
          const side = Math.max(1, Math.trunc(v.Size * (1 + f.drive(v))));
          const size: [number, number] = [Math.max(1, Math.floor(WIDTH / side)), Math.max(1, Math.floor(HEIGHT / side))];
          this.run("shrink", picture.texture, small, { a: size, size });
          this.run("blocks", small.texture, picture, { a: size });
          break;
        }
        case "Tint":
          effect("tint", [...hsv(v.Dark % 360, 0.8, 1), v.Amount], hsv(v.Light % 360, 0.6, 1));
          break;
        case "Glow": {
          // a wide blur looks the same on a 4x smaller picture and costs far less
          const scale = v.Radius < 4 ? 1 : 4;
          const size: [number, number] = [WIDTH / scale, HEIGHT / scale];
          const sigma = v.Radius / scale;
          this.run("shrink", picture.texture, small, { a: size, size });
          this.run("blur", small.texture, small2, { a: [1, 0, sigma, 1], b: size, size });
          this.run("blur", small2.texture, small, { a: [0, 1, sigma, v.Amount * (1 + f.drive(v))], b: size, size });
          this.run("smooth_", small.texture, halo, { a: [1 / scale, 1 / scale], add: true });
          break;
        }
      }
    }
    this.run("clip", picture.texture, memory);
    this.run("add", memory.texture, halo, { add: true });
    this.run("show", halo.texture, null);
  }
}
