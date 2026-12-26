/**
 * Recording: what is played by hand becomes notes in the pattern being edited, on its grid.
 * The player loops meanwhile and the new notes join what is already there.
 */

import type { Status } from "./messages";
import {
  putNotes, showPitch, stepsOf, ticksPerBar, ticksPerSecond, ticksPerStep, type Note, type Pattern,
} from "./song";
import { app } from "./state";

/** One played note. Times are in seconds on the clock of the audio context. */
interface Take {
  track: number;
  pattern: string;
  pitch: number;
  velocity: number;
  /** The place in the song where it began, in ticks. */
  tick: number;
  begin: number;
  end: number | null; // still held
}

const modulo = (a: number, b: number) => ((a % b) + b) % b;
const ticksOf = (pattern: Pattern) => pattern.bars * ticksPerBar(app.song);

export const CLICKS = ["Off", "Recording", "Always"] as const;

class Recorder {
  on = false;
  /** Bars of clicks before it starts. */
  countIn = 1;
  private click: (typeof CLICKS)[number] = "Recording";
  private from = 0; // what is played before that is only practice
  private clock = { tick: 0, time: 0 };
  private takes: Take[] = [];
  private place = 0; // in the pattern
  private around = false;

  constructor() {
    app.onstop = () => this.stop(true);
  }

  /** While the pattern already plays it joins in at once, otherwise it counts in. */
  start() {
    const { audio } = app;
    if (!audio) return;
    if (app.playing && app.mode === "Loop") {
      this.from = audio.heardAt(performance.now());
    } else {
      app.countIn(this.countIn);
      this.from = this.countIn ? Infinity : audio.heardAt(performance.now());
    }
    this.on = true;
    this.around = false;
    this.sendClick();
  }

  /** `all`: the player stops too. */
  stop(all = false) {
    if (this.on) {
      const now = app.audio!.heardAt(performance.now());
      for (const take of this.takes) take.end ??= now;
      this.on = false;
      this.sendClick();
    }
    this.write(all);
  }

  get metronome() {
    return this.click;
  }

  set metronome(value) {
    this.click = value;
    this.sendClick();
  }

  private sendClick() {
    app.audio?.send({ type: "click", on: this.click === "Always" || (this.click === "Recording" && this.on) });
  }

  /** A key went down, or up (velocity 0), at `time` of `performance.now()`. */
  note(pitch: number, velocity: number, time: number) {
    if (!this.on) return;
    const now = app.audio!.heardAt(time);
    const held = this.takes.find((take) => take.pitch === pitch && take.end === null);
    if (held) held.end = Math.max(held.begin, now);
    if (velocity) {
      const { track } = app;
      const pattern = track.patterns[track.current];
      const speed = ticksPerSecond(app.song);
      // a little early is still the first step
      if (now < this.from - ticksPerStep(pattern) / 2 / speed) return;
      this.takes.push({
        track: track.id, pattern: track.current, pitch, velocity,
        tick: this.clock.tick + (now - this.clock.time) * speed, begin: now, end: null,
      });
      showPitch(track, pitch);
    }
    this.write();
  }

  /** Call with every report of the engine. */
  update({ playing, tick, time }: Status) {
    if (!playing) return;
    this.clock = { tick, time };
    if (this.on) {
      if (tick < 0) this.from = time - tick / ticksPerSecond(app.song);
      const place = modulo(tick, ticksOf(app.track.patterns[app.track.current]));
      if (place < this.place && tick >= 0) this.around = true;
      this.place = place;
    }
    this.write();
  }

  /** True once after each time around: that much is one step of Undo. */
  passed() {
    const { around } = this;
    this.around = false;
    return around;
  }

  /** The notes not in the pattern yet, as they will be. */
  waiting(track: number, name: string, pattern: Pattern): Note[] {
    return this.takes.filter((take) => take.track === track && take.pattern === name)
      .map((take) => this.fit(take, pattern).note);
  }

  /** To the grid. `wait` = how many ticks after the beginning its step comes, when it was played early. */
  private fit(take: Take, pattern: Pattern): { note: Note; wait: number } {
    const size = ticksPerStep(pattern);
    const steps = stepsOf(pattern, app.song);
    const tick = modulo(take.tick, ticksOf(pattern));
    const end = take.end ?? app.audio!.heardAt(performance.now());
    const step = Math.round(tick / size);
    const length = Math.round((tick + (end - take.begin) * ticksPerSecond(app.song)) / size) - step;
    const first = step % steps;
    return {
      note: [first, take.pitch, Math.min(Math.max(1, length), steps - first), take.velocity],
      wait: step * size - tick,
    };
  }

  /**
   * Moves finished notes to the pattern. One played early waits until the player has passed its step,
   * otherwise it would sound twice.
   */
  private write(all = false) {
    const speed = ticksPerSecond(app.song);
    this.takes = this.takes.filter((take) => {
      const pattern = app.song.tracks.find(({ id }) => id === take.track)?.patterns[take.pattern];
      if (!pattern) return false; // removed meanwhile
      if (take.end === null) return true;
      const { note, wait } = this.fit(take, pattern);
      if (!all && this.clock.time < take.begin + wait / speed + 0.001) return true;
      putNotes(pattern, pattern.notes, [note], app.song);
      app.changed();
      return false;
    });
  }
}

export const recorder = new Recorder();
