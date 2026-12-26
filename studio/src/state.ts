/** What the whole app shares: the song, the selected track and the player. */

import { Mode } from "./engine";
import type { Audio } from "./audio";
import type { Status } from "./messages";
import { newTrack, readSong, ticksPerBar, type Sound, type Song, type Track } from "./song";

/** The owner of automation of the mixer; 0 = the envelope, otherwise a block id. */
export const MIXER = -1;

class App {
  song: Song = readSong({ tracks: [newTrack("Track 1")] });
  track: Track = this.song.tracks[0];
  audio: Audio | null = null;
  volume = 0.5;

  mode: "Loop" | "Song" = "Loop";
  playing = false;
  /** Where the player is, 12 ticks per quarter note; below 0 while it counts in. */
  tick = 0;
  startBar = 0;
  /** The last report of the engine: how loud the tracks and the output are, what the limiter does. */
  meters: Pick<Status, "levels" | "output" | "reduction"> = { levels: new Float32Array(0), output: 0, reduction: 1 };

  /** The automation shown in the timeline. */
  lane: { owner: number; label: string } | null = null;
  clipboard: { name: string; sound: Sound } | null = null;

  /** Counts changes of the song, so others can see there is something new. */
  version = 0;
  /** Rebuilds the panels from the song. */
  refresh: () => void = () => {};
  /** The player is about to stop. */
  onstop: () => void = () => {};
  private syncing = false;

  /** Call after every change of the song. */
  changed() {
    this.version++;
    if (this.syncing) return;
    this.syncing = true;
    queueMicrotask(() => {
      this.syncing = false;
      this.audio?.sync(this.song);
    });
  }

  select(track: Track) {
    if (track !== this.track) this.lane = null;
    this.track = track;
    this.refresh();
  }

  /** Replaces the whole song (Open, Undo). Keeps the track at the same place selected. */
  setSong(song: Song, trackIndex = 0) {
    this.song = song;
    this.track = song.tracks[Math.min(trackIndex, song.tracks.length - 1)];
    this.startBar = Math.min(this.startBar, song.bars - 1);
    this.changed();
  }

  play() {
    this.audio?.wake();
    this.audio?.send({ type: "play", mode: Mode[this.mode], bar: this.startBar });
    this.playing = this.audio !== null;
    this.tick = 0;
  }

  /** Loops the patterns after `bars` bars of clicks. */
  countIn(bars: number) {
    if (this.playing) this.stop();
    this.mode = "Loop";
    this.audio?.wake();
    this.audio?.send({ type: "countIn", bars });
    this.playing = this.audio !== null;
    this.tick = -bars * ticksPerBar(this.song);
  }

  stop() {
    this.onstop();
    this.audio?.send({ type: "stop" });
    this.playing = false;
  }

  setVolume(value: number) {
    this.volume = value;
    this.audio?.send({ type: "volume", value });
  }

  setStart(bar: number) {
    this.startBar = bar;
    this.audio?.send({ type: "start", bar });
  }

  note(pitch: number, velocity: number, track = this.track.id) {
    this.audio?.wake();
    this.audio?.send({ type: "note", track, pitch, velocity });
  }
}

export const app = new App();
