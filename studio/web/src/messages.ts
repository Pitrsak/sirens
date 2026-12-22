/** What the page tells the audio thread. */
export type Command =
  | { type: "load"; json: Uint8Array }
  | { type: "play"; bar: number }
  | { type: "stop" }
  | { type: "note"; track: number; pitch: number; velocity: number }
  | { type: "mute"; track: number; muted: boolean }
  | { type: "volume"; value: number };

/** What the audio thread reports about 30 times a second. */
export interface Status {
  playing: boolean;
  tick: number;
  peaks: number[];
}
