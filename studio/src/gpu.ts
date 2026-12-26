/** Running the programs from shaders.ts on the graphics card. */

import { HEIGHT, SWARM_FRAGMENT, SWARM_VERTEX, VERTEX, fragment, type Program } from "./shaders";

export type Vec = number[];

/** A picture the programs can draw into and read from. */
export interface Target {
  texture: WebGLTexture;
  frame: WebGLFramebuffer;
  width: number;
  height: number;
}

export interface Options {
  a?: Vec;
  b?: Vec;
  c?: Vec;
  /** Five colours, 15 numbers. */
  palette?: Float32Array;
  extra?: WebGLTexture;
  /** Add to what is there instead of replacing it. */
  add?: boolean;
  /** Only the corner of this size, one pixel for each of the 640 x 360. */
  size?: [number, number];
}

const TONES = 96; // points of the spectrum
const UNIFORMS = ["a", "b", "c", "hear", "pal", "size", "scale", "image", "extra", "sound"] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
interface Built {
  program: WebGLProgram;
  at: Uniforms;
}

export class Gpu {
  /** 16-bit colours: long trails stay smooth and the fluid can be computed. */
  readonly deep: boolean;
  private readonly programs = new Map<string, Built>();
  private readonly sound: WebGLTexture;
  private readonly tones = new Uint8Array(TONES * 4);
  private hear: Vec = [0, 0, 0, 0];

  constructor(readonly gl: WebGL2RenderingContext) {
    this.deep = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    gl.bindVertexArray(gl.createVertexArray());
    gl.blendFunc(gl.ONE, gl.ONE);
    this.sound = this.texture(TONES, 1, false);
  }

  texture(width: number, height: number, deep: boolean): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, deep ? gl.RGBA16F : gl.RGBA8, width, height);
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    return texture;
  }

  target(width: number, height: number): Target {
    const { gl } = this;
    const target = { texture: this.texture(width, height, this.deep), frame: gl.createFramebuffer()!, width, height };
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return target;
  }

  free({ texture, frame }: Target) {
    this.gl.deleteTexture(texture);
    this.gl.deleteFramebuffer(frame);
  }

  clear(target: Target) {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, target.frame);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  upload(texture: WebGLTexture, picture: HTMLCanvasElement) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture);
  }

  /** What the programs hear in this frame, all 0..1. */
  listen(spectrum: Float32Array, hear: Vec) {
    const { gl, tones } = this;
    spectrum.forEach((level, i) => (tones[i * 4] = level * 255));
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.sound);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TONES, 1, gl.RGBA, gl.UNSIGNED_BYTE, tones);
    this.hear = hear;
  }

  /** Runs a program over the whole `to` (null = the screen). */
  run(name: Program, from: WebGLTexture, to: Target | null, options: Options = {}) {
    const { gl } = this;
    this.prepare(this.built(name, VERTEX, () => fragment(name)), to, options);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, from);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, options.extra ?? null);
    if (options.add) gl.enable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  /** Adds a cloud of points to the picture. */
  swarm(count: number, to: Target, options: Options) {
    const { gl } = this;
    this.prepare(this.built("swarm", SWARM_VERTEX, () => SWARM_FRAGMENT), to, options);
    gl.enable(gl.BLEND);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.disable(gl.BLEND);
  }

  private prepare({ program, at }: Built, to: Target | null, { a, b, c, palette, size }: Options) {
    const { gl } = this;
    const [width, height] = size ?? (to ? [to.width, to.height] : [gl.drawingBufferWidth, gl.drawingBufferHeight]);
    const four = (v: Vec = []) => [0, 1, 2, 3].map((i) => v[i] ?? 0);
    gl.useProgram(program);
    gl.uniform4fv(at.a, four(a));
    gl.uniform4fv(at.b, four(b));
    gl.uniform4fv(at.c, four(c));
    gl.uniform4fv(at.hear, four(this.hear));
    if (palette) gl.uniform3fv(at.pal, palette);
    gl.uniform2f(at.size, width, height);
    gl.uniform1f(at.scale, size ? 1 : height / HEIGHT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.frame ?? null);
    gl.viewport(0, 0, width, height);
  }

  private built(name: string, vertex: string, source: () => string): Built {
    const known = this.programs.get(name);
    if (known) return known;
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, source()]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs = gl.getAttachedShaders(program)!.map((s) => gl.getShaderInfoLog(s));
      throw new Error(`Shader ${name}: ${logs.join(" ")}`);
    }
    const at = Object.fromEntries(UNIFORMS.map((u) => [u, gl.getUniformLocation(program, u)])) as Uniforms;
    gl.useProgram(program);
    ["image", "extra", "sound"].forEach((u, unit) => gl.uniform1i(at[u as "image"], unit));
    const built = { program, at };
    this.programs.set(name, built);
    return built;
  }
}
