/** Ready-made sets of layers for the Visual tab, and random ones. */

import { LAYERS, kindOf } from "./catalog";
import { PALETTES } from "./palettes";
import { newLayer, type Layer } from "./song";

type Part = [layer: string, values?: Record<string, number | string>];

const SCENES: Record<string, Part[]> = {
  "Event Horizon": [
    ["Flow", { Style: "Caustics", Palette: "Ember", Speed: 0.25, Brightness: 0.5 }],
    ["Shockwave", { Strength: 0.8, Shine: 0.4 }],
    ["Black Hole", { Palette: "Ember" }],
    ["Glow", { Amount: 0.5, Radius: 14 }],
    ["Film"],
  ],
  "Liquid Glass": [
    ["Gradient", { Style: "Fold", Palette: "Ember" }],
    ["Glass", { Type: "Slats", Count: 12 }],
    ["Film", { Grain: 0.06, Vignette: 0.3, Contrast: 0.2 }],
  ],
  "Ink": [
    ["Ink", { Palette: "Sunset" }],
    ["Glow", { Amount: 0.35, Radius: 16 }],
    ["Film", { Grain: 0.05 }],
  ],
  "Chrome": [
    ["Gradient", { Style: "Drape", Palette: "Infrared", Brightness: 0.3, Speed: 0.3 }],
    ["Shockwave", { Shine: 0.5 }],
    ["Orb", { Palette: "Infrared" }],
    ["Glow", { Amount: 0.4, Radius: 16 }],
    ["Film"],
  ],
  "Night Drive": [
    ["Landscape", { Palette: "Sunset" }],
    ["Glow", { Amount: 0.6, Radius: 8 }],
    ["RGB Split", { Shift: 1 }],
    ["Film", { Grain: 0.06 }],
  ],
  "Hyperspace": [
    ["Tunnel", { Palette: "Neon" }],
    ["Shockwave", { Strength: 0.7 }],
    ["Glow", { Amount: 0.7, Radius: 10 }],
    ["Film"],
  ],
  "Stardust": [
    ["Flow", { Style: "Hyperfluid", Palette: "Ocean", Brightness: 0.18, Speed: 0.2 }],
    ["Swarm", { Shape: "Sphere", Palette: "Ice" }],
    ["Glow", { Amount: 0.8, Radius: 12 }],
    ["Film"],
  ],
  "Galaxy": [
    ["Swarm", { Shape: "Galaxy", Palette: "Sunset", Amount: 30, Speed: 0.4, Size: 2 }],
    ["Glow", { Amount: 0.9, Radius: 14 }],
    ["Film", { Grain: 0.05 }],
  ],
  "Cathedral": [
    ["Flow", { Style: "Geometric", Palette: "Wada 295", Speed: 0.4 }],
    ["Liquify", { Strength: 0.8 }],
    ["Kaleidoscope", { Parts: 10 }],
    ["Glow", { Amount: 0.35, Radius: 12 }],
    ["Film", { Contrast: 0.6, Vignette: 0.6 }],
  ],
  "Honey": [
    ["Flow", { Style: "Lava", Palette: "Lava" }],
    ["Glass", { Type: "Honeycomb", Count: 9, Refraction: 0.14, Rainbow: 0.2 }],
    ["Glow", { Amount: 0.4, Radius: 10 }],
    ["Film"],
  ],
  "Aquarium": [
    ["Flow", { Style: "Caustics", Palette: "Ocean", Speed: 0.5 }],
    ["Swarm", { Shape: "Sea", Palette: "Ice", Amount: 20, Size: 2 }],
    ["Orb", { Glass: 1, Size: 0.42, Palette: "Ice" }],
    ["Glow", { Amount: 0.45, Radius: 12 }],
    ["Film"],
  ],
  "Ripples": [
    ["Gradient", { Style: "Twist", Palette: "Seaglass", Cycles: 1.5 }],
    ["Glass", { Type: "Rings", Count: 9, Refraction: 0.12 }],
    ["Shockwave"],
    ["Film"],
  ],
};

export const SCENE_NAMES = Object.keys(SCENES);

/** A layer with these values; choices and palettes are given by name. */
function build([name, values = {}]: Part): Layer {
  const layer = newLayer(name);
  const { params } = kindOf(LAYERS, name);
  for (const [label, value] of Object.entries(values)) {
    const names = params.find((p) => p.label === label)!.choices ?? PALETTES.map((p) => p.name);
    layer.values[label] = typeof value === "number" ? value : names.indexOf(value);
  }
  return layer;
}

export const scene = (name: string): Layer[] => SCENES[name].map(build);

const chance = (p: number) => Math.random() < p;
const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const whole = (lo: number, hi: number) => Math.floor(between(lo, hi + 1));
const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

/** Something new: a background, sometimes something in front of it, and effects that fit, all in the same colours. */
export function surprise(): Layer[] {
  const Palette = whole(0, PALETTES.length - 1);
  const Speed = between(0.2, 0.9);
  const react = () => ({ "React to": pick([1, 2, 2, 3, 5]), Reaction: between(0.8, 1.6) });
  const swarm = (): Part => ["Swarm", {
    Palette, Shape: whole(0, 3), Amount: between(8, 24), Spread: between(0, 0.6), Size: between(1.6, 3.2), ...react(),
  }];
  const hole = (): Part => ["Black Hole", {
    Palette, Size: between(0.15, 0.32), Tilt: between(5, 40), Roll: between(-40, 40), Disk: between(0.6, 1.1),
  }];
  const orb = (): Part => ["Orb", { Palette, Size: between(0.35, 0.6), Waves: Math.random(), Glass: pick([0, 0, 1]), ...react() }];
  const flow = (Brightness: number): Part => ["Flow", { Palette, Speed, Brightness, Style: whole(0, 7), Zoom: between(0.7, 1.6), ...react() }];
  const gradient = (Brightness: number): Part => ["Gradient", {
    Palette, Speed, Brightness, Style: whole(0, 5), Seed: between(0, 20), Angle: between(0, 360),
    Cycles: between(0.8, 2), Sharpness: between(0.4, 0.95), ...react(),
  }];
  const ink = (): Part => ["Ink", { Palette, Swirl: Math.random(), Size: between(0.7, 1.8), Fade: between(0.2, 0.8) }];

  const parts: Part[] = [];
  const plan = pick(["colours", "colours", "object", "object", "space"]);
  if (plan === "colours") parts.push(pick([flow, gradient])(0.9), ...(chance(0.25) ? [swarm()] : []));
  if (plan === "object") parts.push(...(chance(0.7) ? [pick([flow, gradient])(0.25)] : []), pick([swarm, orb, hole, ink])());
  if (plan === "space") {
    parts.push(pick<Part>([
      ["Tunnel", { Palette, Speed, Twist: between(-1.5, 1.5), Square: pick([0, 0, 1]), ...react() }],
      ["Landscape", { Palette, Speed: between(0.6, 2), Height: between(0.7, 2) }],
    ]));
  }
  if (plan === "colours" || chance(0.25)) {
    parts.push(...pick<Part[]>([
      [["Glass", {
        Type: whole(0, 5), Count: whole(4, 18), Refraction: between(0.06, 0.2), Angle: pick([0, 0, 30, 45, 90]),
        Rainbow: between(0.05, 0.3), Wobble: chance(0.4) ? Math.random() * 0.6 : 0, ...react(),
      }]],
      [["Kaleidoscope", { Parts: whole(3, 14), Spin: between(-20, 20) }]],
      [["Liquify", { Strength: between(0.6, 1.4), Swirl: Math.random() }]],
      [["Liquify"], ["Kaleidoscope", { Parts: whole(3, 10) }]],
    ]));
  }
  // behind a hole or an orb, not through it
  if (chance(0.4)) {
    parts.splice(plan === "object" ? parts.length - 1 : parts.length, 0, ["Shockwave", { Strength: between(0.3, 1), Speed: between(1, 3) }]);
  }
  if (chance(0.7)) parts.push(["Glow", { Amount: plan === "colours" ? between(0.1, 0.3) : between(0.3, 0.8), Radius: between(6, 18) }]);
  parts.push(["Film", { Grain: between(0, 0.12), Vignette: between(0.2, 0.6), Contrast: between(0.1, 0.5) }]);
  return parts.map(build);
}
