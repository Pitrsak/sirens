/** All sliders of the app: blocks, visual layers, envelope, light. Same as in the Python app. */

export interface Param {
  label: string;
  lo: number;
  hi: number;
  def: number;
  unit?: string;
  /** Logarithmic: the same stretch of the bar is the same ratio (frequencies, times). */
  log?: boolean;
  /** The value moves in steps of this size. */
  step?: number;
  help?: string;
  /** Buttons instead of a slider; the value is the index of the chosen one. */
  choices?: string[];
}

export interface Kind {
  name: string;
  /** Makes sound or draws, as opposed to changing what is above. */
  source: boolean;
  params: Param[];
}

type Extra = Omit<Param, "label" | "lo" | "hi" | "def">;
const p = (label: string, lo: number, hi: number, def: number, extra: Extra = {}): Param => ({ label, lo, hi, def, ...extra });
const choice = (label: string, choices: string[], def: number, help?: string): Param => ({
  label, lo: 0, hi: choices.length - 1, def, step: 1, help, choices,
});
const source = (name: string, params: Param[]): Kind => ({ name, source: true, params });
const effect = (name: string, params: Param[]): Kind => ({ name, source: false, params });

export const INSTRUMENT: Param[] = [
  p("Attack", 0.001, 4, 0.01, { unit: "s", log: true, help: "How fast a note starts after the key is pressed." }),
  p("Decay", 0.01, 4, 0.3, { unit: "s", log: true, help: "How fast it then falls to the sustain level." }),
  p("Sustain", 0, 1, 0.7, { help: "Level while the key is held (1 = full)." }),
  p("Release", 0.01, 8, 0.4, { unit: "s", log: true, help: "How long the note fades after the key is released." }),
  p("Volume", 0, 1, 0.8, { help: "Loudness of this instrument." }),
];

const PITCH: Param[] = [
  p("Octave", -3, 3, 0, { step: 1, help: "Shift the played notes by whole octaves." }),
  p("Detune", -100, 100, 0, { unit: "ct", help: "Fine tuning in cents (100 cents = one semitone)." }),
  p("Pitch drop", 0, 48, 0, {
    unit: "st", step: 1,
    help: "Each note starts this many semitones higher and quickly falls to its pitch. Kick drums, toms, lasers.",
  }),
  p("Drop time", 0.01, 1, 0.06, { unit: "s", log: true, help: "How fast the pitch falls back to the note." }),
];
const LEVEL = p("Level", 0, 1, 0.5, { help: "Loudness of this source." });

export const BLOCKS: Kind[] = [
  source("Oscillator", [
    choice("Wave", ["Sine", "Saw", "Square", "Triangle"], 1,
      "Sine is pure and soft, Saw bright and buzzy, Square hollow, Triangle in between."),
    ...PITCH,
    p("Brightness", 0, 1, 1, { help: "How sharp the wave is: lower = rounder, softer sound." }),
    LEVEL,
  ]),
  source("Supersaw", [
    ...PITCH,
    p("Spread", 0, 1, 0.5, { help: "How far apart the seven saws are tuned: more = wider, richer." }),
    p("Center", 0, 1, 0.7, { help: "Balance between the middle saw and the detuned ones." }),
    LEVEL,
  ]),
  source("FM", [
    ...PITCH,
    p("Ratio", 0.25, 8, 2, {
      step: 0.25,
      help: "Speed of the modulating sine against the note. Whole numbers sound musical, others metallic.",
    }),
    p("Index", 0, 20, 4, { help: "How strongly it modulates: more = brighter, harsher." }),
    LEVEL,
  ]),
  source("Additive", [
    ...PITCH,
    LEVEL,
    ...[1, 0.5, 0.333, 0.25, 0.2, 0.167, 0.143].map((level, i) => p(`Harmonic ${i + 1}`, 0, 1, level)),
  ]),
  source("Noise", [LEVEL]),
  source("Sampler", [p("Pitch", -24, 24, 0, { unit: "st", step: 1, help: "Shift in semitones." }), LEVEL]),
  effect("Filter", [
    choice("Mode", ["Low-pass", "Band-pass", "High-pass"], 0,
      "Low-pass keeps the lows (darker), High-pass the highs (thinner), Band-pass a band around the cutoff."),
    p("Cutoff", 20, 20000, 1200, { unit: "Hz", log: true, help: "Where the filter starts cutting." }),
    p("Resonance", 1, 10, 1, { help: "Boost right at the cutoff: higher = sharper, whistling." }),
    p("Envelope", 0, 1, 0, { help: "Each note opens the filter and lets it close again (pluck, wah)." }),
    p("Wobble", 0, 0.9, 0, { help: "An LFO moving the cutoff up and down." }),
    p("Wobble rate", 0.1, 16, 2, { unit: "Hz", log: true, help: "How fast it wobbles." }),
  ]),
  effect("Distortion", [
    p("Drive", 1, 50, 5, {
      log: true, help: "How hard the wave is pushed into the curve: more drive, flatter tops, rougher sound.",
    }),
    p("Mix", 0, 1, 1, { help: "0 = original sound, 1 = fully distorted." }),
  ]),
  effect("Bitcrush", [
    p("Bits", 1, 12, 4, {
      step: 1, help: "Fewer bits, fewer allowed levels (2 to the bits): more broken, digital sound.",
    }),
    p("Mix", 0, 1, 1, { help: "0 = original sound, 1 = fully crushed." }),
  ]),
  effect("Chorus", [
    p("Depth", 0, 5, 1, { help: "How much the copies wander in pitch." }),
    p("Mix", 0, 1, 0.5, { help: "0 = original sound only, 1 = copies only." }),
  ]),
  effect("Delay", [
    p("Time", 0.02, 2, 0.25, { unit: "s", log: true, help: "Time between echoes." }),
    p("Feedback", 0, 0.95, 0.4, { help: "How much of each echo comes back again." }),
    p("Mix", 0, 1, 0.4, { help: "How loud the echoes are next to the original." }),
  ]),
  effect("Reverb", [
    p("Size", 0, 1, 0.8, { help: "Size of the room: bigger = longer tail." }),
    p("Damping", 0, 1, 0.5, { help: "How quickly the high frequencies die out in the tail." }),
    p("Mix", 0, 1, 0.3, { help: "0 = dry, 1 = only the reverb." }),
  ]),
];

export const REACT = ["None", "Level", "Bass", "Mid", "High", "Beat"];
const react = (def: number): Param[] => [
  choice("React to", REACT, def, "Which part of the sound drives this layer."),
  p("Reaction", 0, 2, 1, { help: "How strongly it reacts." }),
];
const colour = (hue: number): Param[] => [
  p("Color", 0, 360, hue, { unit: "deg", help: "Hue on the colour wheel (0 red, 120 green, 240 blue)." }),
  p("Brightness", 0, 1, 0.9),
];
const LINE = p("Line", 1, 8, 2, { unit: "px", step: 1 });

export const LAYERS: Kind[] = [
  source("Ring", [
    ...react(2),
    p("Size", 0.05, 0.5, 0.2, { help: "Radius as a part of the picture height." }),
    p("Spectrum", 0, 1, 0.5, { help: "How much the outline follows the spectrum." }),
    ...colour(200),
    LINE,
  ]),
  source("Wave", [
    ...react(1),
    p("Height", 0, 1, 0.3, { help: "How tall the wave is drawn." }),
    p("Position", 0, 1, 0.5, { help: "Vertical position (0 top, 1 bottom)." }),
    ...colour(160),
    LINE,
  ]),
  source("Bars", [
    ...react(0),
    p("Count", 8, 96, 48, { step: 1 }),
    p("Height", 0, 1, 0.5),
    choice("Place", ["Bottom", "Center"], 0, "Grow from the bottom edge or both ways from the middle."),
    ...colour(280),
  ]),
  source("Particles", [
    ...react(5),
    p("Amount", 0, 1, 0.5, { help: "How many particles are born." }),
    p("Speed", 0.5, 10, 3, { unit: "px", help: "How fast they fly (pixels per frame)." }),
    p("Size", 1, 8, 2, { unit: "px", step: 1 }),
    p("Life", 0.8, 0.99, 0.95, { help: "How slowly they fade out." }),
    ...colour(30),
  ]),
  source("Orbit", [
    ...react(1),
    p("Count", 1, 24, 6, { step: 1 }),
    p("Radius", 0, 0.5, 0.3, { help: "Size of the orbit as a part of the picture height." }),
    p("Speed", -2, 2, 0.2, { help: "Turns per second (minus = the other way)." }),
    p("Size", 1, 40, 8, { unit: "px" }),
    ...colour(100),
  ]),
  effect("Feedback", [
    p("Fade", 0.5, 0.99, 0.9, { help: "How long old frames stay (higher = longer trails)." }),
    p("Zoom", 0.9, 1.1, 1.02, { help: "Above 1 old shapes fly outwards, below 1 inwards." }),
    p("Spin", -5, 5, 0.5, { unit: "deg", help: "Turn of the old frame every frame." }),
    ...react(0),
  ]),
  effect("Mirror", [choice("Mode", ["Left-right", "Top-bottom", "Both"], 0)]),
  effect("Glow", [
    p("Amount", 0, 2, 0.8, { help: "Strength of the halo." }),
    p("Radius", 1, 30, 10, { unit: "px", help: "How far the halo reaches." }),
    ...react(0),
  ]),
  effect("Warp", [
    p("Amount", 0, 40, 10, { unit: "px", help: "How far pixels are moved." }),
    p("Waves", 1, 10, 3, { help: "How many waves fit across the picture." }),
    p("Speed", 0, 5, 1, { help: "How fast the waves move." }),
    ...react(2),
  ]),
  effect("RGB Split", [p("Shift", 0, 30, 4, { unit: "px" }), ...react(5)]),
  effect("Pixelate", [p("Size", 1, 40, 8, { unit: "px", help: "Size of one square." }), ...react(0)]),
  effect("Tint", [
    p("Dark", 0, 360, 240, { unit: "deg", help: "Hue for dark parts." }),
    p("Light", 0, 360, 30, { unit: "deg", help: "Hue for bright parts." }),
    p("Amount", 0, 1, 1, { help: "0 = original colours, 1 = fully tinted." }),
  ]),
];

export const LIGHT: Param[] = [
  p("Brightness", 0, 1, 1, { help: "Maximum brightness of the light." }),
  p("Smoothing", 0, 0.95, 0.6, { help: "Higher = slower, softer changes. Lower = sharper flashes." }),
  p("Address", 1, 510, 1, { help: "DMX channel of red. Green and blue are the next two." }),
  p("Universe", 0, 15, 0, { help: "Art-Net universe the light listens on." }),
];

export const kindOf = (catalog: Kind[], name: string) => catalog.find((kind) => kind.name === name)!;

export function defaults(params: Param[]): Record<string, number> {
  return Object.fromEntries(params.map((param) => [param.label, param.def]));
}

// value <-> position 0..1 on a slider or in the automation row
export function toUnit({ lo, hi, log }: Param, value: number): number {
  return log ? Math.log(value / lo) / Math.log(hi / lo) : (value - lo) / (hi - lo);
}

export function fromUnit({ lo, hi, log }: Param, unit: number): number {
  const u = Math.min(1, Math.max(0, unit));
  return log ? lo * (hi / lo) ** u : lo + u * (hi - lo);
}
