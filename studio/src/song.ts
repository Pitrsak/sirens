/** The song as data. It is exactly what gets saved, in the same format as the Python app. */

import { BLOCKS, INSTRUMENT, LAYERS, LIGHT, defaults, kindOf, type Kind, type Param } from "./catalog";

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
  bars: number;
  grid: number;
  notes: Note[];
}
export interface Sound {
  instrument: Values;
  automation: Lanes;
  blocks: Block[];
}
export interface Track extends Sound {
  id: number;
  name: string;
  muted: boolean;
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
export interface Song {
  tempo: number;
  bars: number;
  tracks: Track[];
  visual: Layer[];
  light: Values;
}

export const TICKS_PER_BAR = 48;
export const BEATS_PER_BAR = 4;
export const GRIDS = [16, 12, 24, 48];
export const PATTERN_NAMES = [..."ABCDEFGH"];
export const MAX_TRACKS = 8;
export const MIN_BARS = 4;
export const MAX_BARS = 512;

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
export const newPattern = (bars = 1, grid = 16): Pattern => ({ bars, grid, notes: [] });
export const newTrack = (name: string): Track => ({
  id: newId(), name, muted: false, current: "A", view_low: 48,
  instrument: defaults(INSTRUMENT), automation: {}, blocks: [],
  patterns: Object.fromEntries(PATTERN_NAMES.map((n) => [n, newPattern()])), arrangement: {},
});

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

function readPattern(raw: unknown): Pattern {
  const item = object(raw);
  const pattern = newPattern(
    [1, 2, 4].includes(item.bars as number) ? (item.bars as number) : 1,
    GRIDS.includes(item.grid as number) ? (item.grid as number) : 16,
  );
  const steps = stepsOf(pattern);
  for (const n of Array.isArray(item.notes) ? item.notes : []) {
    if (!Array.isArray(n) || n.length < 3 || !(n[0] >= 0 && n[0] < steps)) continue;
    pattern.notes.push([
      Math.trunc(n[0]), integer(n[1], 0, 127, 60), integer(n[2], 1, steps, 1), integer(n[3], 1, 127, 100),
    ]);
  }
  return pattern;
}

function readTrack(raw: Raw, index: number): Track {
  const patterns = object(raw.patterns);
  const isPattern = (name: unknown): name is string => PATTERN_NAMES.includes(name as string);
  return {
    ...newTrack(typeof raw.name === "string" && raw.name ? raw.name : `Track ${index + 1}`),
    ...readSound(raw),
    muted: raw.muted === true,
    current: isPattern(raw.current) ? raw.current : "A",
    view_low: integer(raw.view_low, 0, 103, 48),
    patterns: Object.fromEntries(PATTERN_NAMES.map((name) => [name, readPattern(patterns[name])])),
    arrangement: Object.fromEntries(
      Object.entries(object(raw.arrangement)).filter(
        (entry): entry is [string, string] => /^\d+$/.test(entry[0]) && +entry[0] < MAX_BARS && isPattern(entry[1]),
      ),
    ),
  };
}

export function readSong(raw: unknown): Song {
  const data = object(raw);
  const tracks = list(data.tracks).slice(0, MAX_TRACKS).map(readTrack);
  return {
    tempo: clamp(data.tempo, 40, 200, 110),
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

// --- notes ---

export const stepsOf = (pattern: Pattern) => pattern.bars * pattern.grid;

export const noteAt = (pattern: Pattern, step: number, pitch: number) =>
  pattern.notes.find((n) => n[1] === pitch && n[0] <= step && step < n[0] + n[2]);

/**
 * Another grid: notes move to the nearest new step (step 4 of 16 = step 3 of 12).
 * One that lands on another note or behind the end goes away; overlaps are cut short.
 */
export function setGrid(pattern: Pattern, grid: number) {
  const scale = grid / pattern.grid;
  pattern.grid = grid;
  const kept: Note[] = [];
  for (const [oldStep, pitch, oldLength, velocity] of [...pattern.notes].sort((a, b) => a[0] - b[0])) {
    const step = Math.floor(oldStep * scale + 0.5);
    const length = Math.max(1, Math.floor(oldLength * scale + 0.5));
    if (step >= stepsOf(pattern) || kept.some((n) => n[1] === pitch && n[0] === step)) continue;
    for (const n of kept) if (n[1] === pitch && n[0] < step && step < n[0] + n[2]) n[2] = step - n[0];
    kept.push([step, pitch, Math.min(length, stepsOf(pattern) - step), velocity]);
  }
  pattern.notes = kept;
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
export const barsToSeconds = (song: Song, bars: number) => (bars * BEATS_PER_BAR * 60) / song.tempo;

/** The path of the sound, e.g. "Oscillator + Noise -> Filter". */
export function describe(blocks: Block[]): string {
  return blocks.filter((b) => b.enabled).reduce(
    (text, b) => (text ? text + (kindOf(BLOCKS, b.block).source ? " + " : " -> ") + b.block : b.block), "");
}
