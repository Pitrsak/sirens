/** Worker: renders a whole song to a 24-bit stereo WAV, faster than it plays. */

import { CHUNK, Engine, Mode, type Sample } from "./engine";

export interface ExportJob {
  wasm: ArrayBuffer;
  json: Uint8Array;
  samples: Sample[];
  volume: number;
}
/** Seconds done so far, then the file. */
export type ExportMessage = number | Blob;

const RATE = 44100;
export const TAIL = 3; // seconds for the last notes to fade

// The page imports TAIL from here too; there is no job to wait for then.
if (typeof document === "undefined") {
  self.onmessage = ({ data }: MessageEvent<ExportJob>) => self.postMessage(render(data));
}

function render({ wasm, json, samples, volume }: ExportJob): Blob {
  const engine = new Engine(wasm, RATE);
  engine.load(json);
  samples.forEach((sample) => engine.setSample(sample));
  engine.api.set_master(volume);
  // let the volume settle before the first note
  for (let i = 0; i < RATE * 0.1; i += CHUNK) engine.process();
  engine.api.play(Mode.Once, 0);
  let late = engine.api.latency(); // the sound comes out a little later, the file should not start late

  // collected in parts of about 3 s: many tiny ones would make the file slow to put together
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let part = new Uint8Array(0);
  let at = 0;
  let frames = 0;
  for (let tail = RATE * TAIL; tail > 0; ) {
    const [left, right] = engine.process();
    for (let i = late; i < CHUNK; i++) {
      if (at === part.length) {
        part = new Uint8Array(CHUNK * 1024 * 6);
        parts.push(part);
        at = 0;
        self.postMessage(frames / RATE);
      }
      for (const channel of [left, right]) {
        const value = Math.round(channel[i] * 8388607);
        part[at++] = value;
        part[at++] = value >> 8;
        part[at++] = value >> 16;
      }
    }
    frames += CHUNK - late;
    late = 0;
    if (!engine.api.playing()) tail -= CHUNK;
  }
  parts[parts.length - 1] = part.slice(0, at);
  return new Blob([header(frames), ...parts], { type: "audio/wav" });
}

function header(frames: number): ArrayBuffer {
  const bytes = frames * 6;
  const view = new DataView(new ArrayBuffer(44));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 6, true);
  view.setUint16(32, 6, true);
  view.setUint16(34, 24, true);
  text(36, "data");
  view.setUint32(40, bytes, true);
  return view.buffer as ArrayBuffer;
}
