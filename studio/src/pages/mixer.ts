/** Mixer tab: how loud each track is, where it comes from, and what makes room for what. */

import { DUCK, MIX, fromUnit, toUnit, type Param } from "../catalog";
import { audible, type Track } from "../song";
import { app } from "../state";
import { Sidebar, drag, h, type Control } from "../ui";

const [VOLUME, PAN] = MIX;
const MASTER: Param = {
  label: "Master", lo: 0, hi: 1, def: 0.5,
  help: "Overall loudness. After it a limiter turns down moments that would be too loud, so they are not cut off.",
};
const FALL = 0.85; // how much of a level is left after 1/30 s
const PAN_SNAP = 5; // close to the middle = the middle

const db = (level: number) => 20 * Math.log10(Math.max(level, 1e-6));
const volumeText = (value: number) => (value <= VOLUME.lo ? "off" : value.toFixed(1));
const panText = (value: number) => (value ? `${value < 0 ? "L" : "R"}${Math.abs(value).toFixed(0)}` : "C");

/** Makes an element a slider for the keyboard and screen readers; returns what shows its value to them. */
function accessible(el: HTMLElement, param: Param, label: string, get: () => number, set: (value: number) => void) {
  el.tabIndex = 0;
  el.setAttribute("role", "slider");
  el.setAttribute("aria-label", label);
  el.setAttribute("aria-valuemin", String(param.lo));
  el.setAttribute("aria-valuemax", String(param.hi));
  el.addEventListener("dblclick", () => set(param.def));
  el.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    set(fromUnit(param, Math.min(1, Math.max(0, toUnit(param, get()) + step * 0.01))));
  });
  return (value: number) => el.setAttribute("aria-valuenow", value.toFixed(2));
}

/** An upright slider with the level behind it. */
function fader(param: Param, label: string, get: () => number, set: (value: number) => void) {
  const dark = h("i"); // covers the part of the meter above the level
  const knob = h("div", { class: "knob" });
  const zero = param === VOLUME && h("div", { class: "zero" });
  if (zero) zero.style.bottom = `${toUnit(param, 0) * 100}%`;
  const el = h("div", { class: "fader" }, h("div", { class: "meter" }, dark), zero, knob);
  const announce = accessible(el, param, label, get, set);
  const pick = (_x: number, y: number) => set(fromUnit(param, Math.min(1, Math.max(0, 1 - y / el.clientHeight))));
  drag(el, { vertical: true, down: pick, move: pick });
  let shown = NaN;
  let level = 0;
  return {
    el,
    show(now: number) {
      level = Math.max(now, level * FALL);
      dark.style.transform = `scaleY(${1 - Math.min(1, Math.max(0, toUnit(VOLUME, db(level))))})`;
      const value = get();
      if (value === shown) return;
      shown = value;
      knob.style.bottom = `${toUnit(param, value) * 100}%`;
      announce(value);
    },
  };
}

function panBar(label: string, get: () => number, set: (value: number) => void) {
  const mark = h("i");
  const el = h("div", { class: "pan" }, mark);
  const announce = accessible(el, PAN, label, get, set);
  const pick = (x: number) => {
    const value = Math.round(fromUnit(PAN, Math.min(1, Math.max(0, x / el.clientWidth))));
    set(Math.abs(value) < PAN_SNAP ? 0 : value);
  };
  drag(el, { down: pick, move: pick });
  let shown = NaN;
  return {
    el,
    show() {
      const value = get();
      if (value === shown) return;
      shown = value;
      mark.style.left = `${4 + toUnit(PAN, value) * 92}%`;
      announce(value);
    },
  };
}

/** One track. It stays the same element while the track is there, so a drag is not interrupted. */
function strip(first: Track) {
  let track = first;
  const setter = (label: string) => (value: number) => {
    if (track !== app.track) app.select(track);
    track.mix.values[label] = value;
    app.changed();
  };
  const toggle = (kind: string, letter: string, label: string, flip: () => void) =>
    h("button", { class: `option ${kind}`, type: "button", title: label, "aria-label": label,
      onmousedown: (e: Event) => e.preventDefault(), onclick: () => {
        flip();
        app.changed();
        app.refresh();
      } }, letter);

  const title = h("button", { class: "title", type: "button", onclick: () => app.select(track) });
  const pan = panBar("Pan", () => track.mix.values.Pan, setter("Pan"));
  const volume = fader(VOLUME, "Volume", () => track.mix.values.Volume, setter("Volume"));
  const reading = h("div", { class: "info" });
  const ducking = h("div", { class: "info" });
  const solo = toggle("solo", "S", "Solo", () => (track.mix.solo = !track.mix.solo));
  const mute = toggle("mute", "M", "Mute", () => (track.muted = !track.muted));
  const el = h("div", { class: "strip" },
    title, pan.el, ducking, volume.el, reading, h("div", { class: "switches" }, solo, mute));

  return {
    el,
    refresh(now: Track) {
      track = now;
      title.textContent = title.title = track.name;
      el.classList.toggle("selected", track === app.track);
      el.classList.toggle("silent", !audible(app.song, track));
      solo.setAttribute("aria-pressed", String(track.mix.solo));
      mute.setAttribute("aria-pressed", String(track.muted));
      const by = app.song.tracks.find((t) => t.id === track.mix.duck_by);
      ducking.textContent = by ? `\u2193 ${by.name}` : "";
      ducking.title = by ? `Ducks when ${by.name} plays` : "";
    },
    tick(level: number) {
      volume.show(level);
      pan.show();
      const { Volume, Pan } = track.mix.values;
      const text = `${volumeText(Volume)} / ${panText(Pan)}`;
      if (reading.textContent !== text) reading.textContent = text;
    },
  };
}

export function mixerPage() {
  const strips = new Map<number, ReturnType<typeof strip>>();
  const row = h("div", { class: "strips" });
  const master = fader(MASTER, "Master", () => app.volume, (value) => app.setVolume(value));
  const limiter = h("div", { class: "info" });
  const reading = h("div", { class: "info" });
  let reduction = 1;
  let selected = 0;
  let sliders: { el: Control; get: () => number }[] = [];
  const panel = new Sidebar();
  const el = h("main", {}, h("div", { class: "content" }, h("div", { class: "mixer" }, row,
    h("div", { class: "strip" }, h("div", { class: "title" }, "Master"), limiter, master.el, reading))), panel.el);

  function refresh() {
    const { song, track } = app;
    for (const [id, { el }] of strips) {
      if (song.tracks.some((t) => t.id === id)) continue;
      el.remove();
      strips.delete(id);
    }
    song.tracks.forEach((t, i) => {
      let s = strips.get(t.id);
      if (!s) strips.set(t.id, (s = strip(t)));
      if (row.children[i] !== s.el) row.insertBefore(s.el, row.children[i] ?? null);
      s.refresh(t);
    });

    const { mix } = track;
    sliders = [];
    const params = (list: Param[]) => {
      for (const p of list) {
        const slider = panel.slider(p, mix.values[p.label], (value) => {
          mix.values[p.label] = value;
          app.changed();
        });
        sliders.push({ el: slider, get: () => mix.values[p.label] });
      }
    };
    panel.rebuild(() => {
      panel.group(track.name);
      params(MIX);
      panel.group("Ducking");
      const others = song.tracks.filter((t) => t !== track);
      panel.dropdown("Under", ["None", ...others.map((t) => t.name)], others.findIndex((t) => t.id === mix.duck_by) + 1, (i) => {
        mix.duck_by = i ? others[i - 1].id : 0;
        app.changed();
        app.refresh();
      }, "Every note of that track turns this one down for a moment. Bass under the kick: the kick gets room and the " +
        "song starts to pump. It works also when that track is muted.");
      if (mix.duck_by) params(DUCK);
      panel.group("Master");
      sliders.push({
        el: panel.slider(MASTER, app.volume, (value) => app.setVolume(value)), get: () => app.volume,
      });
      panel.note("To move these sliders with the song, pick them in Automation on the Song tab.");
    });
  }

  function tick() {
    const { meters, song } = app;
    song.tracks.forEach((t, i) => strips.get(t.id)?.tick(meters.levels[i] ?? 0));
    master.show(meters.output);
    for (const { el, get } of sliders) el.show(get());
    reading.textContent = app.volume.toFixed(2);
    // the reading comes back slowly, short moments could not be read
    reduction = Math.min(meters.reduction, reduction + (1 - reduction) * 0.1);
    limiter.textContent = reduction < 0.99 ? `limit ${db(reduction).toFixed(1)}` : "";
    if (app.track.id !== selected) {
      selected = app.track.id;
      strips.get(selected)?.el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  return { el, refresh, tick };
}
