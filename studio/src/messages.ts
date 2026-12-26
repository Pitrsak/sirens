import type { Sample } from "./engine";

/** What the page tells the audio thread. */
export type Command =
  | { type: "sync"; json: Uint8Array; tracks: number }
  | { type: "sample"; sample: Sample }
  | { type: "play"; mode: number; bar: number }
  | { type: "countIn"; bars: number }
  | { type: "click"; on: boolean }
  | { type: "start"; bar: number }
  | { type: "stop" }
  | { type: "note"; track: number; pitch: number; velocity: number }
  | { type: "volume"; value: number };

/** What the audio thread reports about 30 times a second. */
export interface Status {
  playing: boolean;
  /** Where the player is, 12 ticks per quarter note; below 0 while it counts in. */
  tick: number;
  /** When that is, on the clock of the audio context. */
  time: number;
  /** The loudest sample of each track since the last report. */
  levels: Float32Array;
  /** The loudest sample that went to the speakers. */
  output: number;
  /** How far the limiter turned the sound down: 1 = not at all. */
  reduction: number;
}
