/** Runs the engine on the browser's audio thread. */

import { Engine, Mode } from "./engine";
import type { Command, Status } from "./messages";

declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const TRACKS = 8;

class Sirens extends AudioWorkletProcessor {
  private engine: Engine;
  private blocks = 0;
  private readonly every = Math.round(sampleRate / 128 / 30);

  constructor(options: { processorOptions: { wasm: ArrayBuffer } }) {
    super();
    this.engine = new Engine(options.processorOptions.wasm, sampleRate);
    this.port.onmessage = (event: MessageEvent<Command>) => this.handle(event.data);
  }

  private handle(command: Command) {
    const { api } = this.engine;
    switch (command.type) {
      case "load":
        this.engine.load(command.json);
        break;
      case "play":
        api.play(Mode.Song, command.bar);
        break;
      case "stop":
        api.stop();
        break;
      case "note":
        api.note(command.track, command.pitch, command.velocity);
        break;
      case "mute":
        api.set_muted(command.track, command.muted ? 1 : 0);
        break;
      case "volume":
        api.set_master(command.value);
        break;
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [left, right] = this.engine.process();
    outputs[0][0].set(left);
    outputs[0][1]?.set(right);
    if (++this.blocks % this.every === 0) {
      const { api } = this.engine;
      const status: Status = {
        playing: api.playing() === 1,
        tick: api.position(),
        peaks: Array.from({ length: TRACKS }, (_, track) => api.take_peak(track)),
      };
      this.port.postMessage(status);
    }
    return true;
  }
}

registerProcessor("sirens", Sirens);
