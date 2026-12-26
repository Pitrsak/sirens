/**
 * The picture that reacts to music, made of layers from top to bottom like the blocks of a sound.
 * Simple shapes are drawn on a small canvas and added to the picture, everything else runs on the GPU.
 *
 * Every frame starts from the last one when there is a Feedback layer, otherwise from black.
 * Glow is only added to what is shown, not to what is remembered, or everything would turn white.
 *
 * All sizes are for a picture of 640 x 360. It is drawn 1x to 3x finer, as the screen and the GPU allow.
 * Speeds are per 1/30 s ("a step"), whatever the frame rate is.
 */

import { REACT } from "./catalog";
import type { Analyzer } from "./analyzer";
import { Fluid } from "./fluid";
import { Gpu, type Options, type Target } from "./gpu";
import { paletteOf } from "./palettes";
import { HEIGHT, WIDTH, type Program } from "./shaders";
import type { Layer, Values } from "./song";

const STEP = 1 / 30;
const SPECTRUM_POINTS = 96;
const BEAT_RISE = 0.45; // a beat = tones jump up at least this much of the strongest recent jump
const BEAT_GAP = 0.18; // shortest time between two beats (s)
const BEAT_FALL = 0.85; // what is left of a beat after one step
const MAX_PARTICLES = 800;
const MAX_SCALE = 3;
const TAU = 2 * Math.PI;

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Loudness on a scale of what was just playing: 0 = the quietest, 1 = the loudest of the last seconds.
 * Music moves only a little on a scale from silence to the limit; like this a kick is always a kick.
 */
class Punch {
  value = 0;
  private lo = 1;
  private hi = 0;

  update(x: number, dt: number) {
    this.hi = Math.max(x, this.hi - 0.05 * dt);
    this.lo = Math.min(x, this.lo + 0.05 * dt);
    const part = clamp((x - this.lo) / Math.max(0.15, this.hi - this.lo));
    const now = clamp(x / 0.3) * (0.3 * x + 0.7 * part * part);
    this.value = Math.max(now, this.value * Math.exp(-7 * dt));
  }
}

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
  /** True only in the frame where a beat starts. */
  struck = false;
  private readonly punches = { Level: new Punch(), Bass: new Punch(), Mid: new Punch(), High: new Punch() };
  private readonly before = new Float32Array(SPECTRUM_POINTS);
  private jump = 0;
  private topJump = 0;
  private lastBeat = -1;

  update(analyzer: Analyzer, dt: number) {
    this.time += dt;
    [this.bass, this.mid, this.high] = analyzer.bands();
    this.level = Math.min(1, Math.max(0, (analyzer.peakDb() + 60) / 60));
    this.wave = analyzer.scope();
    // Something was hit when many tones get louder at once. It also works in loud songs, where the
    // bass never stops. Low tones count more: kicks matter more than hats.
    this.jump *= 0.5 ** (dt / STEP);
    for (let i = 0; i < SPECTRUM_POINTS; i++) {
      this.spectrum[i] = analyzer.at(40 * 300 ** (i / (SPECTRUM_POINTS - 1)));
      this.jump += (Math.max(0, this.spectrum[i] - this.before[i]) * (i < SPECTRUM_POINTS / 3 ? 2 : 0.5)) / SPECTRUM_POINTS;
      this.before[i] = this.spectrum[i];
    }
    this.topJump = Math.max(this.jump, this.topJump * Math.exp(-0.3 * dt));
    this.struck = this.jump > Math.max(0.025, this.topJump * BEAT_RISE) && this.time - this.lastBeat > BEAT_GAP;
    if (this.struck) {
      this.beat = 1;
      this.lastBeat = this.time;
    } else {
      this.beat *= BEAT_FALL ** (dt / STEP);
    }
    this.punches.Level.update(this.level, dt);
    this.punches.Bass.update(this.bass, dt);
    this.punches.Mid.update(this.mid, dt);
    this.punches.High.update(this.high, dt);
  }

  /** The same as `drive`, but against what was just playing: stronger and also good for quiet songs. */
  punch(values: Values): number {
    const source = REACT[Math.round(values["React to"])];
    if (source === "None") return 0;
    return (source === "Beat" ? this.beat : this.punches[source as "Bass"].value) * values.Reaction;
  }

  /** Bass, mid, high and beat for the GPU. */
  get hear() {
    return [this.punches.Bass.value, this.punches.Mid.value, this.punches.High.value, this.beat];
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
type Pen = CanvasRenderingContext2D;
/** `steps` = how many steps of 1/30 s this frame takes. */
type Shape = (g: Pen, v: Values, f: Features, particles: Particle[], steps: number) => void;

// Positions are pixels, and the middle of a pixel is at .5. A finer picture does not need whole ones.
const place = (g: Pen, x: number) => (g.getTransform().a > 1 ? x : Math.trunc(x)) + 0.5;

function polyline(g: Pen, points: [number, number][], closed: boolean, v: Values) {
  g.beginPath();
  for (const [x, y] of points) g.lineTo(place(g, x), place(g, y));
  if (closed) g.closePath();
  g.strokeStyle = css(colour(v));
  const width = Math.round(v.Line);
  g.lineWidth = width > 1 ? width + 1.5 : 1.3; // as thick as OpenCV draws it
  g.lineJoin = g.lineCap = "round";
  g.stroke();
}

function dot(g: Pen, x: number, y: number, radius: number, fill: string) {
  g.beginPath();
  g.arc(place(g, x), place(g, y), place(g, radius), 0, TAU);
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

  Particles(g, v, f, particles, steps) {
    const drive = v["React to"] >= 1 ? f.drive(v) : 0.5; // without a reaction a steady stream
    const born = Math.min(Math.trunc(v.Amount * 40 * drive * steps + Math.random()), MAX_PARTICLES - particles.length);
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
      p.x += p.dx * steps;
      p.y += p.dy * steps;
      p.life *= v.Life ** steps;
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

// --- the painter ---

/** What a layer remembers from frame to frame. */
class Memory {
  readonly particles: Particle[] = [];
  /** Time of its movement: runs faster when the music is strong. */
  phase = 0;
  /** Radius of waves on their way out, below 0 = none. */
  readonly waves = [-1, -1, -1, -1];
  fluid: Fluid | null = null;
  private armed = true;
  private waited = 0;

  /** True when something in the music starts: a beat, or the chosen band jumping up. */
  hit(v: Values, f: Features, dt: number): boolean {
    this.waited += dt;
    const source = REACT[Math.round(v["React to"])];
    if (source === "Beat") return f.struck;
    if (source === "None") {
      if (this.waited < 2) return false;
      this.waited = 0;
      return true;
    }
    const level = v.Reaction ? f.punch(v) / v.Reaction : 0;
    if (level < 0.4) this.armed = true;
    if (!this.armed || level < 0.6 || this.waited < BEAT_GAP) return false;
    this.armed = false;
    this.waited = 0;
    return true;
  }
}

const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

export class Painter {
  readonly features = new Features();
  /** Called when the picture gets finer or coarser. */
  onsize: (width: number, height: number) => void = () => {};
  private readonly gl: WebGL2RenderingContext | null;
  private gpu: Gpu | null = null;
  private readonly pen: Pen;
  private shape: WebGLTexture | null = null;
  private readonly memories = new Map<number, Memory>();
  // the picture and a spare one for effects, what is remembered, the glow
  private large: Target[] = [];
  // two for blurring, always 640 x 360
  private small: Target[] = [];
  private scale = 0;
  private limit = MAX_SCALE;
  private wanted = 0;
  private settling = 0;
  private pace: number[] = [];
  private paceBefore = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.pen = document.createElement("canvas").getContext("2d", { alpha: false })!;
    this.gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
    if (!this.gl) return;
    this.setup();
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => this.setup());
  }

  private setup() {
    this.gpu = new Gpu(this.gl!);
    this.memories.clear();
    this.small = [0, 1].map(() => this.gpu!.target(WIDTH, HEIGHT));
    this.large = [];
    this.scale = 0;
    this.resize(1);
  }

  private resize(scale: number) {
    const gpu = this.gpu!;
    if (scale === this.scale) return;
    this.scale = scale;
    const [width, height] = [WIDTH * scale, HEIGHT * scale];
    const old = this.large;
    for (const canvas of [this.canvas, this.pen.canvas]) [canvas.width, canvas.height] = [width, height];
    this.pen.setTransform(scale, 0, 0, scale, 0, 0);
    this.large = [0, 1, 2, 3].map(() => gpu.target(width, height));
    if (old.length) gpu.run("copy", old[2].texture, this.large[2]); // trails go on
    old.forEach((t) => gpu.free(t));
    this.gl!.deleteTexture(this.shape);
    this.shape = gpu.texture(width, height, false);
    this.settling = 12;
    this.onsize(width, height);
  }

  /** As fine as the place on the screen, but coarser when the GPU cannot keep up. */
  private adapt(dt: number) {
    const wanted = Math.ceil((this.canvas.clientHeight * devicePixelRatio) / HEIGHT - 0.2);
    if (wanted !== this.wanted) {
      this.wanted = wanted;
      this.pace = [];
      this.paceBefore = 0;
    }
    // the first frames after a change are slow for other reasons
    if (this.settling > 0) this.settling--;
    else this.pace.push(dt);
    if (this.pace.length >= 12 && this.pace.reduce((sum, x) => sum + x) > 1) {
      const usual = this.pace.sort((a, b) => a - b)[this.pace.length >> 1];
      this.pace = [];
      if (this.paceBefore && usual > this.paceBefore * 0.85) {
        // it did not help, so something else is slow (a phone saving its battery shows 30 frames anyway)
        this.limit = MAX_SCALE;
        this.paceBefore = Infinity;
      } else if (usual > 1 / 40 && this.scale > 1 && this.paceBefore !== Infinity) {
        this.limit = this.scale - 1;
        this.paceBefore = usual;
      } else if (this.paceBefore !== Infinity) {
        this.paceBefore = 0;
      }
    }
    this.resize(Math.max(1, Math.min(this.limit, MAX_SCALE, wanted)));
  }

  render(layers: Layer[], analyzer: Analyzer, dt: number) {
    const { gl, gpu, features: f, pen } = this;
    f.update(analyzer, dt);
    if (!gl || !gpu || gl.isContextLost()) return;
    this.adapt(dt);
    const steps = dt / STEP;
    const active = layers.filter((layer) => layer.enabled);
    for (const [id, memory] of this.memories) {
      if (layers.some((layer) => layer.id === id)) continue;
      memory.fluid?.free();
      this.memories.delete(id);
    }
    // contrast: quiet tones stay down, strong ones stand out
    gpu.listen(f.spectrum.map((level) => clamp((level - 0.2) / 0.75) ** 1.7), f.hear);

    const [, , memory, halo] = this.large;
    const [small, small2] = this.small;
    let [picture, spare] = this.large;
    const effect = (name: Program, options: Options) => {
      gpu.run(name, picture.texture, spare, options);
      [picture, spare] = [spare, picture];
    };
    gpu.clear(halo);
    if (active.some(({ layer }) => layer === "Feedback")) gpu.run("add", memory.texture, picture);
    else gpu.clear(picture);

    for (const { id, layer, values: v } of active) {
      let m = this.memories.get(id);
      if (!m) this.memories.set(id, (m = new Memory()));
      if (layer in SHAPES) {
        pen.fillStyle = "#000";
        pen.fillRect(0, 0, WIDTH, HEIGHT);
        SHAPES[layer](pen, v, f, m.particles, steps);
        gpu.upload(this.shape!, pen.canvas);
        gpu.run("add", this.shape!, picture, { add: true });
        continue;
      }
      const react = "Reaction" in v ? f.punch(v) : 0;
      const palette = paletteOf(v.Palette).rgb;
      const bright = v.Brightness * (0.8 + 0.3 * react);
      const move = (speed: number, boost = 1.5) => (m.phase += dt * speed * (1 + boost * react));
      const source = (name: Program, options: Options) =>
        gpu.run(name, spare.texture, picture, { ...options, palette, add: true });

      switch (layer) {
        case "Flow":
          source("flow", { a: [Math.round(v.Style), move(v.Speed), react, bright], b: [v.Zoom] });
          break;
        case "Gradient":
          source("gradient", {
            a: [Math.round(v.Style), move(v.Speed * 4, 2.5), react, bright],
            b: [v.Warp * (1 + 0.6 * react), v.Sharpness, v.Cycles, (v.Angle * Math.PI) / 180],
            c: [v.Seed, 0.12 * react],
          });
          break;
        case "Tunnel":
          source("tunnel", { a: [move(v.Speed, 2), v.Twist, v.Square, v.Brightness], b: [react, f.time * v.Spin] });
          break;
        case "Landscape":
          source("landscape", { a: [move(v.Speed), v.Height, v.Sun, v.Brightness], b: [react] });
          break;
        case "Swarm": {
          const count = Math.round(v.Amount * 1000);
          // fewer points are brighter, so the cloud as a whole keeps its light
          const light = v.Brightness * Math.min(1.2, 0.9 * (12000 / count) ** 0.4);
          gpu.swarm(count, picture, {
            a: [Math.round(v.Shape), move(v.Speed), react, v.Size], b: [count, v.Spread, light], palette,
          });
          break;
        }
        case "Ink":
          if (!gpu.deep) break;
          this.pour(m, v, react, dt, palette);
          gpu.run("ink", m.fluid!.carried[0].texture, picture, { a: [v.Brightness], add: true });
          break;
        case "Orb":
          effect("orb", {
            a: [move(v.Speed, 2), v.Size * (1 + 0.18 * react), v.Waves, v.Glass], b: [react, v.Brightness], palette,
          });
          break;
        case "Black Hole":
          effect("hole", {
            a: [v.Size * (1 + 0.12 * react), (v.Tilt * Math.PI) / 180, move(v.Speed), v.Disk],
            b: [react, (v.Roll * Math.PI) / 180], palette,
          });
          break;
        case "Glass":
          effect("glass", {
            a: [Math.round(v.Type), v.Count, v.Refraction * (1 + 1.2 * react), v.Rainbow],
            b: [(v.Angle * Math.PI) / 180, v.Wobble * 0.2, v.Frost * 0.06, move(0.6)], c: [react],
          });
          break;
        case "Kaleidoscope":
          effect("kaleidoscope", {
            a: [Math.round(v.Parts), 0, v.Zoom * (1 + 0.25 * react), move((v.Spin * Math.PI) / 180, 2)],
          });
          break;
        case "Shockwave": {
          m.waves.forEach((r, i) => (m.waves[i] = r < 0 || r > 2.6 ? -1 : r + v.Speed * dt));
          if (m.hit(v, f, dt)) m.waves[Math.max(0, m.waves.indexOf(-1))] = 0;
          if (m.waves.some((r) => r >= 0)) effect("shockwave", { a: m.waves, b: [v.Strength, v.Width, v.Shine] });
          break;
        }
        case "Liquify":
          if (!gpu.deep) break;
          this.stir(m, v, react, dt);
          effect("liquify", { a: [v.Strength], extra: m.fluid!.carried[0].texture });
          break;
        case "Film":
          effect("film", { a: [v.Grain, v.Vignette, v.Contrast, f.time % 60] });
          break;
        case "Feedback": {
          const zoom = (v.Zoom + 0.05 * f.drive(v)) ** steps;
          const turn = ((v.Spin * Math.PI) / 180) * steps;
          effect("feedback", { a: [Math.cos(turn) / zoom, Math.sin(turn) / zoom, v.Fade ** steps] });
          break;
        }
        case "Mirror": {
          const mode = Math.round(v.Mode);
          effect("mirror", { a: [mode !== 1 ? 1 : 0, mode !== 0 ? 1 : 0] });
          break;
        }
        case "Warp":
          effect("warp", { a: [v.Amount * (1 + f.drive(v)), v.Waves, f.time * v.Speed] });
          break;
        case "RGB Split":
          effect("split", { a: [Math.trunc(v.Shift * (1 + 2 * f.drive(v)))] });
          break;
        case "Pixelate": {
          const side = Math.max(1, Math.trunc(v.Size * (1 + f.drive(v))));
          const size: [number, number] = [Math.max(1, Math.floor(WIDTH / side)), Math.max(1, Math.floor(HEIGHT / side))];
          gpu.run("shrink", picture.texture, small, { a: size, size });
          gpu.run("blocks", small.texture, picture, { a: size });
          break;
        }
        case "Tint":
          effect("tint", { a: [...hsv(v.Dark % 360, 0.8, 1), v.Amount], b: hsv(v.Light % 360, 0.6, 1) });
          break;
        case "Glow": {
          // a wide blur looks the same on a 4x smaller picture and costs far less
          const part = v.Radius < 4 ? 1 : 4;
          const size: [number, number] = [WIDTH / part, HEIGHT / part];
          const sigma = v.Radius / part;
          gpu.run("shrink", picture.texture, small, { a: size, size });
          gpu.run("blur", small.texture, small2, { a: [1, 0, sigma, 1], b: size, size });
          gpu.run("blur", small2.texture, small, { a: [0, 1, sigma, v.Amount * (1 + f.drive(v))], b: size, size });
          gpu.run("smooth_", small.texture, halo, { a: [1 / part, 1 / part], add: true });
          break;
        }
      }
    }
    gpu.run("clip", picture.texture, memory);
    gpu.run("add", memory.texture, halo, { add: true });
    gpu.run("show", halo.texture, null);
  }

  /** Two jets of ink draw all the time, every hit throws a few drops in. */
  private pour(m: Memory, v: Values, react: number, dt: number, palette: Float32Array) {
    const fluid = (m.fluid ??= new Fluid(this.gpu!, "ink"));
    const hit = m.hit(v, this.features, dt);
    const time = Math.min(dt, STEP);
    m.phase += dt * (0.5 + 1.2 * react);
    // black drops would not be seen
    const colours = [0, 1, 2, 3, 4].map((i) => [...palette.slice(i * 3, i * 3 + 3)]).filter((c) => Math.max(...c) > 0.3);
    const ink = (i: number, amount: number) => colours[Math.floor(i) % colours.length].map((c) => c * amount);
    const jets = this.features.level > 0.02 || REACT[Math.round(v["React to"])] === "None" ? 2 : 0;
    for (let i = 0; i < jets; i++) {
      const t = m.phase + i * Math.PI;
      const [x, y] = [0.5 + 0.3 * Math.cos(t * 0.9), 0.5 + 0.3 * Math.sin(t * 1.3)];
      const strength = (0.5 + 2.5 * react) * time * 12;
      fluid.push(x, y, 0.06 * v.Size, -Math.sin(t * 0.9) * 0.15 * strength, Math.cos(t * 1.3) * 0.2 * strength);
      fluid.drop(x, y, 0.035 * v.Size, ink(m.phase * 0.25 + i * 2, v.Amount * (1.5 + 8 * react) * time));
    }
    if (hit) {
      const [x, y, turn] = [between(0.25, 0.75), between(0.25, 0.75), Math.random() * TAU];
      const drops = 5;
      for (let i = 0; i < drops; i++) {
        const angle = turn + (i / drops) * TAU + between(-0.3, 0.3);
        const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
        const power = between(0.6, 1.3) * (0.4 + 0.6 * v.Reaction);
        const [px, py] = [x + (dx * 0.09 * HEIGHT) / WIDTH, y + dy * 0.09];
        fluid.push(px, py, 0.09 * v.Size, dx * power, dy * power, between(-0.8, 0.8));
        fluid.drop(px, py, between(0.04, 0.09) * v.Size, ink(m.phase + i, v.Amount * 1.1));
      }
    }
    fluid.flow(time, v.Swirl * 30, v.Fade);
  }

  /** Every hit pushes the picture aside somewhere; it slowly flows back. */
  private stir(m: Memory, v: Values, react: number, dt: number) {
    const fluid = (m.fluid ??= new Fluid(this.gpu!, "map"));
    const time = Math.min(dt, STEP);
    m.phase += dt * (0.4 + react);
    const t = m.phase;
    fluid.push(0.5 + 0.35 * Math.cos(t), 0.5 + 0.32 * Math.sin(t * 1.4), 0.12,
      -Math.sin(t) * 6 * react * time, Math.cos(t * 1.4) * 6 * react * time);
    if (m.hit(v, this.features, dt)) {
      for (let i = 0; i < 3; i++) {
        const angle = Math.random() * TAU;
        const power = between(0.6, 1.4) * v.Reaction;
        fluid.push(between(0.15, 0.85), between(0.15, 0.85), between(0.1, 0.22),
          Math.cos(angle) * power, Math.sin(angle) * power, between(-1.2, 1.2) * v.Reaction);
      }
    }
    fluid.flow(time, v.Swirl * 30, v.Settle);
  }
}
