/** Playing with the computer keyboard, the piano on the page and a MIDI keyboard. */

import { app } from "./state";

/** key -> semitones above C. Y and Z are both here because Czech keyboards swap them. */
const NOTE_KEYS: Record<string, number> = {
  A: 0, W: 1, S: 2, E: 3, D: 4, F: 5, T: 6, G: 7, Y: 8, Z: 8, H: 9, U: 10, J: 11, K: 12, O: 13, L: 14, P: 15,
};
const VELOCITY = 100;

export class Keys {
  octave = 4;
  /** Hold: a note sounds until it is pressed again. */
  hold = false;
  /** Notes sounding now. */
  readonly active = new Set<number>();
  onchange = () => {};
  /** Every note played; velocity 0 = released. `time` is of `performance.now()`. */
  onnote: (note: number, velocity: number, time: number) => void = () => {};
  private readonly held = new Map<string, number>();
  private track = 0;

  constructor(private onspace: () => void, private onrecord: () => void) {
    addEventListener("keydown", (e) => this.down(e));
    addEventListener("keyup", (e) => this.up(e));
    // the release of a key would not arrive
    addEventListener("blur", () => (this.hold ? this.held.clear() : this.releaseAll()));
  }

  get firstNote() {
    return 12 * (this.octave + 1);
  }

  noteOn(note: number, velocity = VELOCITY, time = performance.now()) {
    this.track = app.track.id;
    app.note(note, velocity);
    this.onnote(note, velocity, time);
    this.active.add(note);
    this.onchange();
  }

  noteOff(note: number, time = performance.now()) {
    app.note(note, 0, this.track);
    this.onnote(note, 0, time);
    this.active.delete(note);
    this.onchange();
  }

  press(note: number, velocity?: number, time?: number) {
    if (this.hold && this.active.has(note)) this.noteOff(note, time);
    else this.noteOn(note, velocity, time);
  }

  release(note: number, time?: number) {
    if (!this.hold) this.noteOff(note, time);
  }

  releaseAll() {
    for (const note of this.active) this.noteOff(note);
    this.held.clear();
  }

  setHold(hold: boolean) {
    this.releaseAll();
    this.hold = hold;
    this.onchange();
  }

  shiftOctave(step: number) {
    if (!this.hold) this.releaseAll();
    this.octave = Math.min(7, Math.max(1, this.octave + step));
    this.onchange();
  }

  private down(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey || target.matches("input, select") || document.querySelector("dialog")) return;
    const key = e.key.toUpperCase();
    if (key === " ") {
      if (target.matches("button:focus-visible")) return; // Space presses the button reached with Tab
      e.preventDefault();
      if (!e.repeat) this.onspace();
    } else if (key in NOTE_KEYS) {
      if (e.repeat || this.held.has(key)) return;
      const note = this.firstNote + NOTE_KEYS[key];
      this.held.set(key, note);
      this.press(note, VELOCITY, e.timeStamp);
    } else if (key === "R") {
      if (!e.repeat) this.onrecord();
    } else if ((key === "X" || key === "C") && !e.repeat) {
      this.shiftOctave(key === "X" ? -1 : 1);
    }
  }

  private up(e: KeyboardEvent) {
    const note = this.held.get(e.key.toUpperCase());
    if (note === undefined) return;
    this.held.delete(e.key.toUpperCase());
    this.release(note, e.timeStamp);
  }
}

export const midiSupported = "requestMIDIAccess" in navigator;

/** Listens to all MIDI keyboards, also those connected later. */
export async function connectMidi(keys: Keys) {
  const access = await navigator.requestMIDIAccess();
  const listen = () => access.inputs.forEach((input) => {
    input.onmidimessage = ({ data, timeStamp }) => {
      if (!data) return;
      const [status, note, velocity] = data;
      const kind = status & 0xf0;
      if (kind === 0x90 && velocity > 0) keys.press(note, velocity, timeStamp);
      else if (kind === 0x90 || kind === 0x80) keys.release(note, timeStamp);
    };
  });
  access.onstatechange = listen;
  listen();
}

/** The browser asks for permission only once; after that the keyboard just works. */
export async function midiAllowed(): Promise<boolean> {
  if (!midiSupported) return false;
  const answer = await navigator.permissions?.query({ name: "midi" as PermissionName }).catch(() => null);
  return answer?.state === "granted";
}
