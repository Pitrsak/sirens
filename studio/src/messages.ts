import type { Sample } from "./engine";

/** What the page tells the audio thread. */
export type Command =
  | { type: "sync"; json: Uint8Array }
  | { type: "sample"; sample: Sample }
  | { type: "play"; mode: number; bar: number }
  | { type: "start"; bar: number }
  | { type: "stop" }
  | { type: "note"; track: number; pitch: number; velocity: number }
  | { type: "volume"; value: number };

/** What the audio thread reports about 30 times a second. */
export interface Status {
  playing: boolean;
  tick: number;
}
