/** The song as data. It is exactly what gets saved, in the same format as the Python app. */

import { BLOCKS, DUCK, INSTRUMENT, LAYERS, LIGHT, MIX, defaults, kindOf, type Kind, type Param } from "./catalog";

export type Values = Record<string, number>;
/** slider -> bar -> value */
export type Lanes = Record<string, Record<string, number>>;
/** step, pitch, length, velocity */
export type Note = [number, number, number, number];

export interface Block {
  id: number;
  block: string;
  values: Values;
  extra: { file?: string };
  enabled: boolean;
  automation: Lanes;
}
export interface Pattern {
  /** Shown instead of its letters when not empty. */
  name: string;
  bars: number;
  /** Steps in a whole note, whatever the time signature: 16 = 16ths, 12 = 8th triplets. */
  grid: number;
  notes: Note[];
}
export interface Sound {
  instrument: Values;
  automation: Lanes;
  blocks: Block[];
}
/** The channel of a track in the mixer. */
export interface Mix {
  values: Values;
  automation: Lanes;
  solo: boolean;
  /** The id of the track whose notes turn this one down; 0 = none. In files its number, from 1. */
  duck_by: number;
}
export interface Track extends Sound {
  id: number;
  name: string;
  muted: boolean;
  mix: Mix;
  current: string;
  view_low: number;
  patterns: Record<string, Pattern>;
  arrangement: Record<string, string>;
}
export interface Layer {
  id: number;
  layer: string;
  values: Values;
  enabled: boolean;
}
/** A time signature: 7 and 8 = bars of seven eighth notes. */
export interface Meter {
  beats: number;
  unit: number;
}
export interface Song extends Meter {
  /** Quarter notes per minute. */
  tempo: number;
  bars: number;
  tracks: Track[];
  visual: Layer[];
  light: Values;
}

const TICKS_PER_WHOLE = 48;
export const MAX_BEATS = 32;
/** What one beat can be: from half notes to 16ths. */
export const UNITS = [2, 4, 8, 16];
export const GRIDS = [16, 12, 24, 48];
export const PATTERN_BARS = [1, 2, 4, 8, 16];
export const MIN_BARS = 4;
export const MAX_BARS = 512;
/** How many pitches the pattern editor shows. */
export const VIEW_ROWS = 24;
/** At 1 bpm. */
const TICKS_PER_SECOND = TICKS_PER_WHOLE / 4 / 60;
export const ticksPerSecond = (song: Song) => song.tempo * TICKS_PER_SECOND;
export const ticksPerBeat = (meter: Meter) => TICKS_PER_WHOLE / meter.unit;
export const ticksPerBar = (meter: Meter) => meter.beats * ticksPerBeat(meter);
export const ticksPerStep = (pattern: Pattern) => TICKS_PER_WHOLE / pattern.grid;

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (note: number) => `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;

// Ids live only while the app runs. They let the engine see which block is which after an edit.
let lastId = 0;
const newId = () => ++lastId;

export const newBlock = (name: string): Block => ({
  id: newId(), block: name, values: defaults(kindOf(BLOCKS, name).params), extra: {}, enabled: true, automation: {},
});
export const newLayer = (name: string): Layer => ({
  id: newId(), layer: name, values: defaults(kindOf(LAYERS, name).params), enabled: true,
});
export const newPattern = (bars = 1, grid = 16): Pattern => ({ name: "", bars, grid, notes: [] });
export const newTrack = (name: string): Track => ({
  id: newId(), name, muted: false, current: "A", view_low: 48,
  mix: { values: defaults([...MIX, ...DUCK]), automation: {}, solo: false, duck_by: 0 },
  instrument: defaults(INSTRUMENT), automation: {}, blocks: [],
  patterns: { A: newPattern() }, arrangement: {},
});

// --- patterns: A to Z, then AA, AB, ... ---

const isLetters = (v: unknown): v is string => typeof v === "string" && /^[A-Z]{1,3}$/.test(v);

export const patternIds = (track: Track) =>
  Object.keys(track.patterns).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));

export const patternLabel = (track: Track, id: string) => track.patterns[id]?.name || id;

const letters = (n: number): string => (n < 26 ? "" : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));

/** Adds a pattern under the first free letters and starts editing it. */
export function addPattern(track: Track, pattern: Pattern) {
  let n = 0;
  while (track.patterns[letters(n)]) n++;
  track.current = letters(n);
  track.patterns[track.current] = pattern;
}

/** Removes the pattern being edited, also from the timeline. */
export function removePattern(track: Track) {
  const ids = patternIds(track);
  const at = ids.indexOf(track.current);
  delete track.patterns[track.current];
  for (const [bar, id] of Object.entries(track.arrangement)) if (id === track.current) delete track.arrangement[bar];
  track.current = ids[at + 1] ?? ids[at - 1];
}

export const audible = (song: Song, track: Track) => (song.tracks.some((t) => t.mix.solo) ? track.mix.solo : !track.muted);

// --- reading files: anything missing or odd becomes a default ---

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const object = (v: unknown): Raw => (isObject(v) ? v : {});
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(isObject) : []);
const clamp = (v: unknown, lo: number, hi: number, def: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
const integer = (v: unknown, lo: number, hi: number, def: number) => Math.trunc(clamp(v, lo, hi, def));

function readValues(params: Param[], raw: unknown): Values {
  const values = object(raw);
  return Object.fromEntries(params.map((p) => [p.label, clamp(values[p.label], p.lo, p.hi, p.def)]));
}

function readLanes(params: Param[], raw: unknown): Lanes {
  const lanes: Lanes = {};
  for (const p of params) {
    const points = Object.entries(object(object(raw)[p.label])).filter(([bar]) => /^\d+$/.test(bar));
    if (points.length) lanes[p.label] = Object.fromEntries(points.map(([b, v]) => [b, clamp(v, p.lo, p.hi, p.def)]));
  }
  return lanes;
}

const known = (catalog: Kind[], name: unknown) => catalog.find((kind) => kind.name === name);

export function readSound(raw: Raw): Sound {
  return {
    instrument: readValues(INSTRUMENT, raw.instrument),
    automation: readLanes(INSTRUMENT, raw.automation),
    blocks: list(raw.blocks).flatMap((item) => {
      const kind = known(BLOCKS, item.block);
      if (!kind) return [];
      const file = object(item.extra).file;
      return [{
        id: newId(), block: kind.name, values: readValues(kind.params, item.values),
        extra: typeof file === "string" && file ? { file } : {},
        enabled: item.enabled !== false, automation: readLanes(kind.params, item.automation),
      }];
    }),
  };
}

function readPattern(raw: unknown, meter: Meter): Pattern {
  const item = object(raw);
  const pattern = newPattern(
    PATTERN_BARS.includes(item.bars as number) ? (item.bars as number) : 1,
    GRIDS.includes(item.grid as number) ? (item.grid as number) : 16,
  );
  if (typeof item.name === "string") pattern.name = item.name;
  const steps = stepsOf(pattern, meter);
  for (const n of Array.isArray(item.notes) ? item.notes : []) {
    if (!Array.isArray(n) || n.length < 3 || !(n[0] >= 0 && n[0] < steps)) continue;
    pattern.notes.push([
      Math.trunc(n[0]), integer(n[1], 0, 127, 60), integer(n[2], 1, steps, 1), integer(n[3], 1, 127, 100),
    ]);
  }
  fitGrid(pattern, meter);
  return pattern;
}

function readTrack(raw: Raw, index: number, meter: Meter): Track {
  const arrangement = Object.entries(object(raw.arrangement));
  const current = isLetters(raw.current) ? raw.current : "A";
  // The Python app always saves A to H: the ones nobody touched stay out.
  const patterns = Object.fromEntries(Object.entries(object(raw.patterns)).filter(([id]) => isLetters(id))
    .map(([id, item]) => [id, readPattern(item, meter)] as const)
    .filter(([id, { name, bars, grid, notes }]) => id === current || name || notes.length || bars !== 1 || grid !== 16 ||
      arrangement.some(([, used]) => used === id)));
  if (!Object.keys(patterns).length) patterns.A = newPattern();
  return {
    ...newTrack(typeof raw.name === "string" && raw.name ? raw.name : `Track ${index + 1}`),
    ...readSound(raw),
    muted: raw.muted === true,
    mix: readMix(object(raw.mix)),
    current: current in patterns ? current : Object.keys(patterns)[0],
    view_low: integer(raw.view_low, 0, 127 - VIEW_ROWS, 48),
    patterns,
    arrangement: Object.fromEntries(arrangement.filter((entry): entry is [string, string] =>
      /^\d+$/.test(entry[0]) && +entry[0] < MAX_BARS && isLetters(entry[1]) && entry[1] in patterns)),
  };
}

function readMix(raw: Raw): Mix {
  const params = [...MIX, ...DUCK];
  return {
    values: readValues(params, raw.values), automation: readLanes(params, raw.automation), solo: raw.solo === true,
    duck_by: integer(raw.duck_by, 0, Infinity, 0),
  };
}

export function readSong(raw: unknown): Song {
  const data = object(raw);
  const meter = {
    beats: integer(data.beats, 1, MAX_BEATS, 4), unit: UNITS.includes(data.unit as number) ? (data.unit as number) : 4,
  };
  const tracks = list(data.tracks).map((track, i) => readTrack(track, i, meter));
  for (const { mix } of tracks) mix.duck_by = tracks[mix.duck_by - 1]?.id ?? 0;
  return {
    tempo: clamp(data.tempo, 40, 200, 110),
    ...meter,
    bars: integer(data.bars, MIN_BARS, MAX_BARS, 32),
    tracks: tracks.length ? tracks : [newTrack("Track 1")],
    visual: list(data.visual).flatMap((item) => {
      const kind = known(LAYERS, item.layer);
      if (!kind) return [];
      return [{
        id: newId(), layer: kind.name, values: readValues(kind.params, item.values), enabled: item.enabled !== false,
      }];
    }),
    light: readValues(LIGHT, data.light),
  };
}

/** The text of a file: without the ids. */
export const fileText = (data: unknown) => JSON.stringify(data, (key, value) => (key === "id" ? undefined : value), 1);

/** A song as the text of a file: tracks refer to each other by their number. */
export const songText = (song: Song) => fileText({
  ...song,
  tracks: song.tracks.map((track) => ({
    ...track, mix: { ...track.mix, duck_by: song.tracks.findIndex((t) => t.id === track.mix.duck_by) + 1 },
  })),
});

// --- notes ---

export const stepsPerBar = (pattern: Pattern, meter: Meter) => (pattern.grid * meter.beats) / meter.unit;
export const stepsOf = (pattern: Pattern, meter: Meter) => pattern.bars * stepsPerBar(pattern, meter);

export const noteAt = (pattern: Pattern, step: number, pitch: number) =>
  pattern.notes.find((n) => n[1] === pitch && n[0] <= step && step < n[0] + n[2]);

/**
 * Another grid: notes move to the nearest new step (step 4 of 16 = step 3 of 12).
 * One that lands on another note or behind the end goes away; overlaps are cut short.
 */
export function setGrid(pattern: Pattern, grid: number, meter: Meter) {
  const scale = grid / pattern.grid;
  pattern.grid = grid;
  pattern.notes = tidy(pattern.notes.map(([step, pitch, length, velocity]) =>
    [Math.round(step * scale), pitch, Math.max(1, Math.round(length * scale)), velocity]), stepsOf(pattern, meter));
}

/** The grids that split every beat evenly: an eighth note has no whole number of 8th triplets. */
export const gridsFor = (meter: Meter) => GRIDS.filter((grid) => grid % meter.unit === 0);

/** A grid that does not split the beats evenly becomes a finer one with all its steps, so no note moves. */
function fitGrid(pattern: Pattern, meter: Meter, now = meter) {
  if (pattern.grid % meter.unit) setGrid(pattern, gridsFor(meter).find((grid) => grid % pattern.grid === 0)!, now);
}

const patternsOf = (song: Song) => song.tracks.flatMap((track) => Object.values(track.patterns));

/** How many notes start behind the end of their bar in another time signature. */
export const notesOutside = (song: Song, meter: Meter) => patternsOf(song).reduce((count, pattern) =>
  count + pattern.notes.filter(([step]) => step % stepsPerBar(pattern, song) >= stepsPerBar(pattern, meter)).length, 0);

/**
 * Another time signature: every note stays where it is in its bar. Longer bars get empty beats at the end,
 * shorter ones lose their end and the notes that start there.
 */
export function setMeter(song: Song, meter: Meter) {
  for (const pattern of patternsOf(song)) {
    fitGrid(pattern, meter, song);
    const [before, after] = [stepsPerBar(pattern, song), stepsPerBar(pattern, meter)];
    const move = (step: number) => Math.floor(step / before) * after + Math.min(step % before, after - 1);
    pattern.notes = tidy(pattern.notes.filter(([step]) => step % before < after).map(([step, pitch, length, velocity]) =>
      [move(step), pitch, move(step + length - 1) + 1 - move(step), velocity]), stepsOf(pattern, meter));
  }
  Object.assign(song, meter);
}

/** Copies of the notes that fit together: none behind the end, none over the next one of the same pitch. */
function tidy(notes: Note[], steps: number): Note[] {
  const last = new Map<number, Note>(); // by pitch
  return [...notes].sort((a, b) => a[0] - b[0]).flatMap(([step, pitch, length, velocity]): Note[] => {
    const before = last.get(pitch);
    if (step >= steps || before?.[0] === step) return [];
    if (before) before[2] = Math.min(before[2], step - before[0]);
    const note: Note = [step, pitch, Math.min(length, steps - step), velocity];
    last.set(pitch, note);
    return [note];
  });
}

/** The pattern becomes `rest` and `added`. Where they meet, `rest` gives way. Returns the added ones as placed. */
export function putNotes(pattern: Pattern, rest: Note[], added: Note[], meter: Meter): Note[] {
  const placed = tidy(added, stepsOf(pattern, meter));
  const kept = rest.flatMap((note): Note[] => {
    const [step, pitch, length, velocity] = note;
    const met = placed.filter((n) => n[1] === pitch && n[0] < step + length && step < n[0] + n[2]);
    if (!met.length) return [note];
    const free = Math.min(...met.map((n) => n[0])) - step;
    return free > 0 ? [[step, pitch, free, velocity]] : [];
  });
  pattern.notes = [...kept, ...placed];
  return placed;
}

/** Scrolls the editor so that this pitch is in view. */
export function showPitch(track: Track, pitch: number) {
  if (pitch < track.view_low) track.view_low = pitch;
  if (pitch >= track.view_low + VIEW_ROWS) track.view_low = pitch - VIEW_ROWS + 1;
}

/** Bars up to the end of the last used one, at least 1. */
export function lastBar(song: Song): number {
  const used = song.tracks.flatMap((t) => Object.keys(t.arrangement).map(Number)).filter((bar) => bar < song.bars);
  return used.reduce((last, bar) => Math.max(last, bar + 1), 1);
}

/** m:ss */
export const clock = (seconds: number) => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
export const barsToSeconds = (song: Song, bars: number) => (bars * ticksPerBar(song)) / ticksPerSecond(song);

/** The path of the sound, e.g. "Oscillator + Noise -> Filter". */
export function describe(blocks: Block[]): string {
  return blocks.filter((b) => b.enabled).reduce(
    (text, b) => (text ? text + (kindOf(BLOCKS, b.block).source ? " + " : " -> ") + b.block : b.block), "");
}
