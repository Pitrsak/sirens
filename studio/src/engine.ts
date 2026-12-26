/** The sound engine (Rust compiled to WebAssembly, see engine/src/wasm.rs). */

interface Exports {
  memory: WebAssembly.Memory;
  init(sampleRate: number): void;
  alloc(bytes: number): number;
  load(ptr: number, bytes: number): number;
  sync(ptr: number, bytes: number): number;
  set_sample(track: number, block: number, ptr: number, count: number, rate: number): void;
  output(channel: number): number;
  process(n: number): void;
  play(mode: number, bar: number): void;
  count_in(bars: number): void;
  set_click(on: number): void;
  stop(): void;
  playing(): number;
  position(): number;
  latency(): number;
  levels(count: number): number;
  output_level(): number;
  reduction(): number;
  set_start(bar: number): void;
  note(track: number, pitch: number, velocity: number): void;
  set_master(volume: number): void;
}

/** The sound file of one Sampler block. */
export interface Sample {
  track: number;
  block: number;
  data: Float32Array;
  rate: number;
}

export const CHUNK = 128;
export const Mode = { Loop: 0, Song: 1, Once: 2 } as const;

export class Engine {
  readonly api: Exports;
  private outputs: Float32Array[] = [];

  constructor(wasm: ArrayBuffer, sampleRate: number) {
    // Synchronous on purpose: audio worklets and workers may compile this way.
    this.api = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports as unknown as Exports;
    this.api.init(sampleRate);
  }

  private put(data: Uint8Array | Float32Array): number {
    const ptr = this.api.alloc(data.byteLength);
    new Uint8Array(this.api.memory.buffer, ptr).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return ptr;
  }

  load(json: Uint8Array): boolean {
    return this.api.load(this.put(json), json.length) === 1;
  }

  /** Changes the song while it plays. Parts that are missing in `json` stay as they are. */
  sync(json: Uint8Array): boolean {
    return this.api.sync(this.put(json), json.length) === 1;
  }

  setSample({ track, block, data, rate }: Sample) {
    this.api.set_sample(track, block, this.put(data), data.length, rate);
  }

  /** The loudest sample of each track since the last call. */
  levels(count: number): Float32Array {
    const ptr = this.api.levels(count);
    return new Float32Array(this.api.memory.buffer, ptr, count).slice();
  }

  /** The next 128 samples: left, right, and mono before the master volume. Valid until the next call. */
  process(): Float32Array[] {
    this.api.process(CHUNK);
    const { buffer } = this.api.memory;
    // views die when the memory grows
    if (this.outputs[0]?.buffer !== buffer) {
      this.outputs = [0, 1, 2].map((channel) => new Float32Array(buffer, this.api.output(channel), CHUNK));
    }
    return this.outputs;
  }
}
