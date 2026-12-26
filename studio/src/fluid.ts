/**
 * A liquid simulated on the graphics card (from the Event Horizon studio). Pushes stay in it as swirls.
 * It carries either ink, or a map of where each spot of the picture came from.
 */

import { WIDTH, HEIGHT, type Program } from "./shaders";
import type { Gpu, Options, Target } from "./gpu";

const ROWS = 128; // cells of the grid from top to bottom
const COLUMNS = Math.round((ROWS * WIDTH) / HEIGHT);
const PRESSURE_STEPS = 18;
const FRICTION = 0.9; // what slows the liquid down, per second

export class Fluid {
  /** The ink, or the map. */
  carried: [Target, Target];
  private speed: [Target, Target];
  private pressure: [Target, Target];
  private readonly curl: Target;
  private readonly divergence: Target;

  constructor(private readonly gpu: Gpu, private readonly kind: "ink" | "map") {
    const two = (w: number, h: number): [Target, Target] => [gpu.target(w, h), gpu.target(w, h)];
    this.speed = two(COLUMNS, ROWS);
    this.pressure = two(COLUMNS, ROWS);
    this.carried = kind === "ink" ? two(WIDTH, HEIGHT) : two(COLUMNS * 2, ROWS * 2);
    this.curl = gpu.target(COLUMNS, ROWS);
    this.divergence = gpu.target(COLUMNS, ROWS);
  }

  free() {
    for (const t of [...this.speed, ...this.pressure, ...this.carried, this.curl, this.divergence]) this.gpu.free(t);
  }

  /** Reads the first of the pair, writes the second and swaps them. */
  private step(name: Program, pair: [Target, Target], options: Options = {}) {
    this.gpu.run(name, pair[0].texture, pair[1], options);
    pair.reverse();
  }

  /** Place 0..1 from the top left; radius and speed (per second) in heights of the picture. */
  push(x: number, y: number, radius: number, dx: number, dy: number, spin = 0) {
    this.step("push", this.speed, { a: [x, y, radius], b: [dx * ROWS, dy * ROWS, spin * ROWS] });
  }

  drop(x: number, y: number, radius: number, colour: number[]) {
    this.step("drop", this.carried, { a: [x, y, radius], b: colour });
  }

  /** `fade` = how fast the ink disappears or the picture settles (per second), `swirl` = how curly it gets. */
  flow(dt: number, swirl: number, fade: number) {
    const { gpu, speed, pressure, carried, curl, divergence } = this;
    gpu.run("curl", speed[0].texture, curl);
    this.step("swirl", speed, { extra: curl.texture, a: [swirl * dt] });
    gpu.run("divergence", speed[0].texture, divergence);
    for (let i = 0; i < PRESSURE_STEPS; i++) {
      this.step("pressure", pressure, { extra: divergence.texture, a: [i ? 1 : 0.8] });
    }
    this.step("release", speed, { extra: pressure[0].texture });
    this.step(this.kind === "ink" ? "carry" : "remember", carried, { extra: speed[0].texture, a: [dt, Math.exp(-fade * dt)] });
    this.step("carry", speed, { extra: speed[0].texture, a: [dt, 1 / (1 + FRICTION * dt)] });
  }
}
