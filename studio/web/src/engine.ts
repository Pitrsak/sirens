/** The sound engine (Rust compiled to WebAssembly, see studio/engine/src/wasm.rs). */

interface Exports {
  memory: WebAssembly.Memory;
  init(sampleRate: number): void;
  alloc(bytes: number): number;
  load(ptr: number, bytes: number): number;
  left(): number;
  right(): number;
  process(n: number): void;
  play(mode: number, bar: number): void;
  stop(): void;
  playing(): number;
  position(): number;
  last_bar(): number;
  take_peak(track: number): number;
  note(track: number, pitch: number, velocity: number): void;
  set_muted(track: number, muted: number): void;
  set_master(volume: number): void;
}

export const CHUNK = 128;
export const TICKS_PER_BAR = 48;
export const Mode = { Loop: 0, Song: 1, Once: 2 } as const;

export class Engine {
  readonly api: Exports;
  private outputs: [Float32Array, Float32Array] | null = null;

  constructor(wasm: ArrayBuffer, sampleRate: number) {
    // Synchronous on purpose: audio worklets and workers may compile this way.
    this.api = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports as unknown as Exports;
    this.api.init(sampleRate);
  }

  load(json: Uint8Array): boolean {
    const ptr = this.api.alloc(json.length);
    new Uint8Array(this.api.memory.buffer, ptr, json.length).set(json);
    return this.api.load(ptr, json.length) === 1;
  }

  /** The next 128 samples, left and right. Valid until the next call. */
  process(): [Float32Array, Float32Array] {
    this.api.process(CHUNK);
    // views die when the memory grows
    if (!this.outputs || this.outputs[0].buffer !== this.api.memory.buffer) {
      const { buffer } = this.api.memory;
      this.outputs = [
        new Float32Array(buffer, this.api.left(), CHUNK),
        new Float32Array(buffer, this.api.right(), CHUNK),
      ];
    }
    return this.outputs;
  }
}
