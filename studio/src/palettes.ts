/**
 * Colours for the visual layers: five stops from the first to the last colour of a gradient.
 * A song stores the position in this list, so add new ones only at the end.
 *
 * Wada = combinations from Sanzo Wada's "A Dictionary of Color Combinations" (1933-34), from the darkest
 * to the lightest colour with a deep shade in front. Data: github.com/mattdesl/dictionary-of-colour-combinations,
 * MIT License, Copyright (c) 2020 Matt DesLauriers.
 */
const LIST: [name: string, colours: string][] = [
  ["Ember", "#3a0508 #c8331a #f08a4b #e6b8dc #4b2bd6"],
  ["Neon", "#130559 #f2267a #7a08da #00bfdf #ff8ae0"],
  ["Ocean", "#001122 #0a4fd0 #0088ff #00ffcc #050510"],
  ["Lava", "#1c0004 #a80f08 #ff3300 #ffaa00 #440022"],
  ["Forest", "#001a10 #00713a #00ff66 #b8ffd0 #004488"],
  ["Sunset", "#12052e #6a1b9a #ff3d7f #ff9b2e #fff4c2"],
  ["Ice", "#030a1c #123a8c #3fa9f5 #bdf2ff #ffffff"],
  ["Mono", "#050506 #3c3c42 #8a8a92 #d8d8de #ffffff"],
  ["Fatigue", "#f2c6e6 #8fc4f0 #2a7fd4 #0c3a1a #e0701c"],
  ["Sorbet", "#fff0e0 #ffb3c7 #ff5e7e #6a1b9a #1a0a3a"],
  ["Seaglass", "#e9fbff #7fd6e8 #1789a6 #0b2a3c #f7c59f"],
  ["Acid", "#0a1030 #1d6b6b #7af0c0 #e8f5e0 #d4ff3a"],
  ["Dusk", "#f4efe9 #9aa7c7 #2b2f4a #0b0b10 #ff6a3d"],
  ["Infrared", "#fde2ff #ff3d7f #2b0a3d #ff9b2e #fff4c2"],
  ["Wada 295", "#080410 #1e0e3f #006eb8 #fdbf68 #fff200"],
  ["Wada 247", "#071122 #1c4286 #00978d #bb7125 #ffdd00"],
  ["Wada 284", "#001412 #004f46 #e2625e #00b49b #ffdd00"],
  ["Wada 313", "#040505 #111314 #1a7444 #cc1236 #fff200"],
  ["Wada 267", "#001c2e #006eb8 #00978d #f99d1b #fdbf68"],
  ["Wada 265", "#080410 #1e0e3f #d46d7a #a6a159 #ffdd00"],
  ["Wada 289", "#080410 #1e0e3f #40456a #c7d14f #f8ed43"],
  ["Wada 251", "#0d1113 #34454c #a72144 #1a7444 #fff200"],
  ["Wada 257", "#001c2e #006eb8 #e31f26 #a36aa5 #fcb315"],
  ["Wada 286", "#10111b #40456a #ae5224 #00939b #fcb315"],
  ["Wada 298", "#040505 #111314 #bb7125 #f15a30 #f8ed43"],
  ["Wada 253", "#140511 #501345 #34454c #f68c50 #f8ed43"],
  ["Wada 325", "#040c0b #112f2c #da525d #e2b540 #fbe6a0"],
  ["Wada 256", "#040505 #111314 #009465 #f37420 #eea78c"],
  ["Wada 312", "#001723 #005b8d #ae5224 #709390 #f99d1b"],
  ["Wada 328", "#130d06 #4b3317 #a84222 #00908a #f68c50"],
  ["Wada 309", "#10111b #40456a #064f6e #f68c50 #f3a257"],
  ["Wada 338", "#001412 #004f46 #a62c37 #c0a9b3 #fcb315"],
  ["Wada 271", "#040c0b #112f2c #b71f57 #099197 #96d1aa"],
  ["Wada 258", "#200a0a #802626 #007190 #837e31 #eeb480"],
  ["Wada 278", "#001412 #004f46 #437742 #d6b43e #fdbf68"],
  ["Wada 252", "#022426 #099197 #da525d #bb7125 #c19f2c"],
];

export interface Palette {
  name: string;
  colours: string[];
  /** Red, green and blue 0..1 of all five one after another, as the graphics card wants them. */
  rgb: Float32Array;
}

export const PALETTES: Palette[] = LIST.map(([name, text]) => {
  const colours = text.split(" ");
  const rgb = colours.flatMap((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255));
  return { name, colours, rgb: Float32Array.from(rgb) };
});

export const paletteOf = (value = 0) => PALETTES[Math.round(value)] ?? PALETTES[0];

/** The palette as a CSS background. */
export const swatch = ({ colours }: Palette) => `linear-gradient(90deg, ${colours.join(", ")})`;
