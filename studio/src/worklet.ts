/** Runs the engine on the browser's audio thread. */

import { CHUNK, Engine } from "./engine";
import type { Command, Status } from "./messages";

declare const sampleRate: number;
declare const currentTime: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class Sirens extends AudioWorkletProcessor {
  private engine: Engine;
  private chunks = 0;
  private tracks = 0;
  private readonly every = Math.round(sampleRate / CHUNK / 30);

  constructor(options: { processorOptions: { wasm: ArrayBuffer } }) {
    super();
    this.engine = new Engine(options.processorOptions.wasm, sampleRate);
    this.port.onmessage = (event: MessageEvent<Command>) => this.handle(event.data);
  }

  private handle(command: Command) {
    const { engine } = this;
    switch (command.type) {
      case "sync":
        engine.sync(command.json);
        this.tracks = command.tracks;
        break;
      case "sample":
        engine.setSample(command.sample);
        break;
      case "play":
        engine.api.play(command.mode, command.bar);
        break;
      case "countIn":
        engine.api.count_in(command.bars);
        break;
      case "click":
        engine.api.set_click(+command.on);
        break;
      case "start":
        engine.api.set_start(command.bar);
        break;
      case "stop":
        engine.api.stop();
        break;
      case "note":
        engine.api.note(command.track, command.pitch, command.velocity);
        break;
      case "volume":
        engine.api.set_master(command.value);
        break;
    }
  }

  process(_inputs: Float32Array[][], [speakers, analysis]: Float32Array[][]): boolean {
    const [left, right, dry] = this.engine.process();
    speakers[0].set(left);
    speakers[1]?.set(right);
    analysis[0].set(dry);
    if (++this.chunks % this.every === 0) {
      const { api } = this.engine;
      this.port.postMessage({
        playing: api.playing() === 1, tick: api.position(), time: currentTime + CHUNK / sampleRate,
        levels: this.engine.levels(this.tracks), output: api.output_level(), reduction: api.reduction(),
      } satisfies Status);
    }
    return true;
  }
}

registerProcessor("sirens", Sirens);
