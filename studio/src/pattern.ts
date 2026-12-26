/**
 * Editor of a pattern: rows are pitches, columns steps, the strip at the bottom sets how hard notes are hit.
 * Draw: click adds a note (drag = longer), click on a note deletes it, dragging moves it, its right end makes it
 * longer. Select, or Shift with a mouse: drag a frame around notes, then move, copy or delete them together.
 * Long patterns scroll: drag the bar numbers, or Shift + wheel.
 */

import { recorder } from "./recorder";
import {
  PATTERN_BARS, VIEW_ROWS as ROWS, noteAt, noteName, putNotes, showPitch, stepsOf, stepsPerBar, ticksPerBar, ticksPerBeat,
  ticksPerStep, type Note,
} from "./song";
import { app } from "./state";
import { drag, h, option, touch, wheelSteps } from "./ui";
import { COLOR, View, drawText, line, setFont, type Context } from "./view";

const LABEL_W = 44;
const HEADER_H = 20;
const VEL_H = 44;
const VEL_GAP = 6;
const MIN_BAR_W = 160;
const MIN_STEP_W = 5;
const LABEL_GAP = 30; // the least room for the number of a beat
const BLACK = [1, 3, 6, 8, 10];
// the right end of a note, which makes it longer: this much inside (at most a third of it) and outside
const END_IN = touch ? 12 : 7;
const END_OUT = touch ? 12 : 0;

/** Notes being dragged. Every move starts from how they were, so passing over other notes harms nothing. */
interface Grab {
  kind: "move" | "length";
  note: Note; // under the mouse
  x: number; // where it was taken, in steps and pitches
  y: number;
  notes: Note[];
  rest: Note[];
  /** A click without moving does something of its own. */
  onclick: () => void;
  last: string;
}

/** Copied notes with times in ticks, so they fit any grid. */
let clipboard: Note[] = [];

const least = (notes: Note[], part: 0 | 1) => Math.min(...notes.map((n) => n[part]));
const most = (notes: Note[], part: 0 | 1) => Math.max(...notes.map((n) => n[part]));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class PatternView extends View {
  /** Tools, the canvas and, over the note names, a strip that scrolls the pitch by dragging. */
  readonly box: HTMLElement;
  private selecting = false; // the tool
  private selection = new Set<Note>();
  private grab: Grab | null = null;
  private frame: { x: number; y: number; toX: number; toY: number; before: Note[] } | null = null;
  private velocity = false; // dragging in the Vel strip
  private left = 0; // the first visible place, in bars
  private scrollFrom: { x: number; left: number } | null = null;
  private held = { shift: false, copy: false }; // keys during the click
  private showTools = () => {};

  constructor(private preview: (pitch: number) => void) {
    super("editor");
    this.el.addEventListener("pointerdown", (e) => {
      this.held = { shift: e.shiftKey, copy: e.altKey || e.ctrlKey || e.metaKey };
    });
    const view = this;
    drag(this.el, {
      get vertical() {
        return view.selecting;
      },
      down: (x, y, tap) => this.down(x, y, tap),
      move: (x, y) => this.move(x, y),
      up: () => this.up(),
    });
    this.el.addEventListener("pointermove", (e) => {
      if (e.buttons || e.pointerType === "touch") return;
      const [x, y] = [e.offsetX, e.offsetY];
      const found = x >= LABEL_W && y >= HEADER_H && y < this.velTop ? this.find(x, y) : null;
      this.el.style.cursor = !found ? "" : found.end ? "ew-resize" : "move";
    });
    const scroll = wheelSteps(30, (steps) => this.scroll(-Math.sign(steps)));
    this.el.addEventListener("wheel", (e) => {
      e.preventDefault();
      const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (sideways) this.scrollTo(this.left + (e.deltaX || e.deltaY) / this.barW);
      else scroll(e.deltaY);
    }, { passive: false });
    addEventListener("keydown", (e) => this.key(e));

    const names = h("div", { class: "names" });
    let from = 0;
    let low = 0;
    drag(names, {
      vertical: true,
      down: (_x, y) => {
        from = y;
        low = app.track.view_low;
      },
      move: (_x, y) => this.scroll(low + Math.round((y - from) / this.cell()[1]) - app.track.view_low),
    });
    this.box = h("div", { class: "writer" }, this.tools(), h("div", { class: "pattern" }, this.el, names));
  }

  private tools() {
    const tool = (label: string, selecting: boolean) => option(label, () => {
      this.selecting = selecting;
      this.el.style.touchAction = selecting ? "none" : "";
      this.refresh();
    });
    const [draw, select] = [tool("Draw", false), tool("Select", true)];
    for (const el of [draw, select]) el.setAttribute("role", "radio");
    const all = option("All", () => this.selectAll());
    const [copy, paste] = [option("Copy", () => this.copy()), option("Paste", () => this.paste())];
    const [double, remove] = [option("Duplicate", () => this.duplicate()), option("Delete", () => this.remove())];
    const count = h("span");
    if (!touch) {
      const keys = /Mac/.test(navigator.platform) ? "Cmd" : "Ctrl";
      select.title = "Or hold Shift and drag";
      all.title = `Select all notes (${keys}+A)`;
      copy.title = `${keys}+C, ${keys}+X takes the notes away`;
      paste.title = `${keys}+V`;
      double.title = `Once more, right behind (${keys}+D)`;
      remove.title = "Delete";
    }
    this.showTools = () => {
      const { size } = this.selected;
      draw.setAttribute("aria-checked", String(!this.selecting));
      select.setAttribute("aria-checked", String(this.selecting));
      all.disabled = !this.pattern.notes.length;
      copy.disabled = double.disabled = remove.disabled = !size;
      paste.disabled = !clipboard.length;
      const text = size ? `${size} ${size === 1 ? "note" : "notes"}` : "";
      if (count.textContent !== text) count.textContent = text;
    };
    return h("div", { class: "tools" },
      h("div", { role: "radiogroup", "aria-label": "Tool" }, draw, select), all, copy, paste, double, remove, count);
  }

  private get pattern() {
    return app.track.patterns[app.track.current];
  }

  /** Steps in a bar of the pattern. */
  private get perBar() {
    return stepsPerBar(this.pattern, app.song);
  }

  /** Steps in the whole pattern. */
  private get steps() {
    return stepsOf(this.pattern, app.song);
  }

  private scroll(rows: number) {
    app.track.view_low = clamp(app.track.view_low + rows, 0, 127 - ROWS);
    app.version++;
    this.refresh();
  }

  private scrollTo(left: number) {
    this.left = Math.max(0, Math.min(left, this.pattern.bars - (this.w - LABEL_W) / this.barW));
    this.refresh();
  }

  private get barW() {
    return Math.max((this.w - LABEL_W) / this.pattern.bars, MIN_BAR_W, this.perBar * MIN_STEP_W);
  }

  private get velTop() {
    return this.h - VEL_H;
  }

  private cell(): [number, number] {
    return [this.barW / this.perBar, (this.velTop - VEL_GAP - HEADER_H) / ROWS];
  }

  /** A place in steps and pitches, with fractions. */
  private at(x: number, y: number): [number, number] {
    const [cellW, cellH] = this.cell();
    return [(x - LABEL_W) / cellW + this.left * this.perBar, app.track.view_low + ROWS - (y - HEADER_H) / cellH];
  }

  /** The note at a place on the canvas, and whether it is its right end. */
  private find(x: number, y: number, outside = END_OUT): { note: Note; end: boolean } | null {
    const [step, pitch] = this.at(x, y).map(Math.floor);
    const note = noteAt(this.pattern, step, pitch) ??
      (outside && noteAt(this.pattern, Math.floor(this.at(x - outside, y)[0]), pitch));
    if (!note) return null;
    const [cellW] = this.cell();
    const toEnd = (note[0] + note[2] - this.at(x, y)[0]) * cellW;
    return { note, end: toEnd < Math.min(END_IN, (note[2] * cellW) / 3) };
  }

  /** Selected notes that still exist: after Undo or in another pattern there are none. */
  private get selected() {
    if (!this.selection.size) return this.selection;
    const now = new Set(this.pattern.notes);
    return new Set([...this.selection].filter((note) => now.has(note)));
  }

  private down(x: number, y: number, tap: boolean): boolean {
    if (x < LABEL_W) return false;
    if (y < HEADER_H) {
      this.scrollFrom = { x, left: this.left };
      return true;
    }
    if (y >= this.velTop) {
      this.velocity = true;
      this.setVelocity(x, y);
      return true;
    }
    const { pattern } = this;
    const { shift, copy } = this.held;
    const [step, pitch] = this.at(x, y);
    if (pitch < app.track.view_low || step >= this.steps) return false;
    // a tap means exactly the place under the finger, the wider end is only for dragging
    const found = this.find(x, y, tap ? 0 : END_OUT);
    if (found) {
      const { note, end } = found;
      const selected = this.selected;
      if (shift && selected.has(note)) {
        selected.delete(note);
        this.selection = selected;
        this.refresh();
        return false;
      }
      const together = shift || selected.has(note);
      this.selection = new Set(together ? [...selected, note] : [note]);
      const notes = [...this.selection];
      this.grab = {
        kind: end ? "length" : "move", note, x: step, y: pitch, notes,
        rest: copy ? pattern.notes : pattern.notes.filter((n) => !this.selection.has(n)),
        onclick: () => {
          if (shift || copy) return;
          this.selection = new Set(this.selecting ? [note] : []);
          if (this.selecting) return;
          pattern.notes = pattern.notes.filter((n) => n !== note);
          this.changed();
        },
        last: "0 0",
      };
      this.refresh();
    } else if (this.selecting || shift) {
      this.frame = { x: step, y: pitch, toX: step, toY: pitch, before: this.selecting && shift ? [...this.selected] : [] };
      this.selection = new Set(this.frame.before);
      this.refresh();
    } else {
      const note: Note = [Math.floor(step), Math.floor(pitch), 1, 100];
      this.selection.clear();
      // taken in the middle of its first step
      this.grab = {
        kind: "length", note, x: note[0] + 0.5, y: pitch, notes: [note], rest: pattern.notes, onclick: () => {}, last: "0 0",
      };
      putNotes(pattern, pattern.notes, [note], app.song);
      this.preview(note[1]);
      this.changed();
    }
    return true;
  }

  private move(x: number, y: number) {
    if (this.scrollFrom) return this.scrollTo(this.scrollFrom.left + (this.scrollFrom.x - x) / this.barW);
    if (this.velocity) return this.setVelocity(x, y);
    const [step, pitch] = this.at(x, y);
    if (this.frame) {
      const { frame } = this;
      [frame.toX, frame.toY] = [step, pitch];
      const [x0, x1] = [Math.min(frame.x, step), Math.max(frame.x, step)];
      const [y0, y1] = [Math.min(frame.y, pitch), Math.max(frame.y, pitch)];
      const inside = this.pattern.notes.filter(([s, p, l]) => s < x1 && s + l > x0 && p < y1 && p + 1 > y0);
      this.selection = new Set([...frame.before, ...inside]);
      return this.refresh();
    }
    const { grab } = this;
    if (!grab) return;
    const { notes, rest } = grab;
    let [steps, rows] = [Math.round(step - grab.x), Math.round(pitch - grab.y)];
    if (grab.kind === "length") {
      rows = 0;
    } else {
      steps = clamp(steps, -least(notes, 0), this.steps - 1 - most(notes, 0));
      rows = clamp(rows, -least(notes, 1), 127 - most(notes, 1));
    }
    const now = `${steps} ${rows}`;
    if (now === grab.last) return;
    const drawing = !this.selection.size;
    const rowBefore = grab.last.split(" ")[1];
    grab.last = now;
    grab.onclick = () => {};
    if (grab.kind === "length") this.put(rest, notes, 0, 0, steps);
    else this.put(rest, notes, steps, rows, 0);
    if (drawing) this.selection.clear();
    if (String(rows) !== rowBefore) this.preview(grab.note[1] + rows);
  }

  private up() {
    this.grab?.onclick();
    this.grab = null;
    this.frame = null;
    this.velocity = false;
    this.scrollFrom = null;
    this.refresh();
  }

  /** `rest` and the changed `notes` become the pattern; the notes stay selected. */
  private put(rest: Note[], notes: Note[], steps: number, rows: number, longer: number) {
    this.selection = new Set(putNotes(this.pattern, rest, notes.map(([step, pitch, length, velocity]) =>
      [step + steps, pitch + rows, Math.max(1, length + longer), velocity]), app.song));
    this.changed();
  }

  // --- what the tools and keys do ---

  private key(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (e.defaultPrevented || !this.el.checkVisibility() || target.matches("input, select") ||
      document.querySelector("dialog, .menu")) return;
    const key = e.key.toLowerCase();
    const actions: Record<string, () => void> = e.ctrlKey || e.metaKey
      ? {
        a: () => this.selectAll(), c: () => this.copy(), v: () => this.paste(), d: () => this.duplicate(),
        x: () => {
          this.copy();
          this.remove();
        },
      }
      : !this.selected.size || this.grab ? {} : {
        delete: () => this.remove(),
        backspace: () => this.remove(),
        escape: () => {
          this.selection.clear();
          this.refresh();
        },
        arrowleft: () => (e.shiftKey ? this.nudge(0, 0, -1) : this.nudge(-1, 0)),
        arrowright: () => (e.shiftKey ? this.nudge(0, 0, 1) : this.nudge(1, 0)),
        arrowup: () => this.nudge(0, e.shiftKey ? 12 : 1),
        arrowdown: () => this.nudge(0, e.shiftKey ? -12 : -1),
      };
    if (e.altKey || !Object.hasOwn(actions, key)) return;
    e.preventDefault();
    actions[key]();
  }

  /** Moves the selected notes; not at all when one would leave the pattern. */
  private nudge(steps: number, rows: number, longer = 0) {
    const { selected, pattern } = this;
    const notes = [...selected];
    if (least(notes, 0) + steps < 0 || most(notes, 0) + steps >= this.steps ||
      least(notes, 1) + rows < 0 || most(notes, 1) + rows > 127) return;
    this.put(pattern.notes.filter((n) => !selected.has(n)), notes, steps, rows, longer);
    this.reveal();
    if (rows && notes.length === 1) this.preview(notes[0][1] + rows);
  }

  private selectAll() {
    this.selection = new Set(this.pattern.notes);
    this.refresh();
  }

  private remove() {
    const { selected, pattern } = this;
    if (!selected.size) return;
    pattern.notes = pattern.notes.filter((n) => !selected.has(n));
    this.changed();
  }

  /** The selected notes with times in ticks. */
  private get taken(): Note[] {
    const size = ticksPerStep(this.pattern);
    return [...this.selected].map(([step, pitch, length, velocity]) => [step * size, pitch, length * size, velocity]);
  }

  private copy() {
    const { taken } = this;
    if (taken.length) clipboard = taken;
    this.refresh();
  }

  /** To the same place, also in another pattern or track. If they are already there, right behind them. */
  private paste() {
    if (!clipboard.length) return;
    const { pattern } = this;
    const size = ticksPerStep(pattern);
    const first = least(clipboard, 0);
    // from a later bar than this pattern has
    const bar = ticksPerBar(app.song);
    let shift = first >= pattern.bars * bar ? -Math.floor(first / bar) * bar : 0;
    const there = () => clipboard.every(([tick, pitch]) =>
      pattern.notes.some((n) => n[1] === pitch && n[0] === Math.round((tick + shift) / size)));
    while (there()) shift += span(clipboard);
    this.lay(clipboard, shift);
  }

  private duplicate() {
    const { taken } = this;
    if (taken.length) this.lay(taken, span(taken));
  }

  /** Adds notes given in ticks and selects them. The pattern gets longer when they need it. */
  private lay(ticks: Note[], shift: number) {
    const { pattern, perBar } = this;
    const size = ticksPerStep(pattern);
    const notes = ticks.map(([tick, pitch, length, velocity]): Note =>
      [Math.round((tick + shift) / size), pitch, Math.max(1, Math.round(length / size)), velocity]);
    const longest = PATTERN_BARS[PATTERN_BARS.length - 1];
    if (least(notes, 0) >= longest * perBar) return;
    const bars = PATTERN_BARS.find((n) => n * perBar > most(notes, 0)) ?? longest;
    const longer = bars > pattern.bars;
    if (longer) pattern.bars = bars;
    this.put(pattern.notes, notes, 0, 0, 0);
    this.reveal();
    if (longer) app.refresh(); // the panel shows the length
  }

  /** Scrolls to the selected notes when none of them is in view. */
  private reveal() {
    const notes = [...this.selection];
    const { perBar } = this;
    const right = this.left + (this.w - LABEL_W) / this.barW;
    if (!notes.some(([step]) => step >= this.left * perBar && step < right * perBar)) {
      this.scrollTo(Math.floor(least(notes, 0) / perBar));
    }
    const { view_low } = app.track;
    if (!notes.some(([, pitch]) => pitch >= view_low && pitch < view_low + ROWS)) showPitch(app.track, notes[0][1]);
  }

  /** The notes that start at the step under the mouse, by its height in the strip. If some are selected, only those. */
  private setVelocity(x: number, y: number) {
    const unit = clamp(1 - (y - this.velTop) / VEL_H, 0, 1);
    const step = Math.floor(this.at(x, y)[0]);
    const notes = this.pattern.notes.filter((n) => n[0] === step);
    const { selected } = this;
    const chosen = notes.filter((n) => selected.has(n));
    for (const note of chosen.length ? chosen : notes) note[3] = Math.round(1 + unit * 126);
    this.changed();
  }

  private changed() {
    app.changed();
    this.refresh();
  }

  protected draw(g: Context) {
    this.showTools();
    const { w, h, pattern, velTop, barW, perBar, steps, selected, frame } = this;
    const shown = (w - LABEL_W) / barW; // bars
    this.left = Math.max(0, Math.min(this.left, pattern.bars - shown));
    const [cellW, cellH] = this.cell();
    const low = app.track.view_low;
    const bottom = HEADER_H + ROWS * cellH;
    const origin = LABEL_W - this.left * barW;
    g.fillStyle = COLOR.viewport;
    g.fillRect(0, 0, w, h);

    // rows: black keys darker, a name at every C
    setFont(g, 9);
    for (let row = 0; row < ROWS; row++) {
      const pitch = low + ROWS - 1 - row;
      const y = HEADER_H + row * cellH;
      if (BLACK.includes(pitch % 12)) {
        g.fillStyle = COLOR.background;
        g.fillRect(LABEL_W, y, w - LABEL_W, cellH);
      }
      if (pitch % 12 === 0) {
        drawText(g, noteName(pitch), 6, y + (cellH - 12) / 2, COLOR.dim);
        line(g, LABEL_W, y + cellH, w, y + cellH, COLOR.border);
      }
    }

    line(g, LABEL_W, velTop, w, velTop, COLOR.border);
    drawText(g, "Vel", 6, velTop + (VEL_H - 12) / 2, COLOR.dim);

    // everything that belongs to steps stays right of the note names
    g.save();
    g.beginPath();
    g.rect(LABEL_W, 0, w - LABEL_W, h);
    g.clip();

    // columns: steps faint, beats stronger, bars strongest
    const { beats, unit } = app.song;
    const perBeat = pattern.grid / unit;
    const labelled = Math.ceil(LABEL_GAP / (perBeat * cellW)); // every how many beats there is room for a number
    const every = pattern.grid === 48 ? 3 : 1; // the fine grid only shows 16ths, all lines would be grey mush
    for (let step = 0; step <= steps; step += every) {
      const x = origin + step * cellW;
      if (x < LABEL_W - barW || x > w) continue;
      const colour = step % perBar === 0 ? COLOR.dim : step % perBeat === 0 ? COLOR.border : COLOR.grid;
      line(g, x, HEADER_H, x, bottom, colour);
      line(g, x, velTop, x, h, colour);
      if (step % perBeat === 0 && step < steps) {
        const beat = step / perBeat;
        const inBar = beat % beats;
        const fits = inBar === 0 || (inBar % labelled === 0 && beats - inBar >= labelled);
        if (fits) drawText(g, `${Math.floor(beat / beats) + 1}.${inBar + 1}`, x + 3, 3, COLOR.dim);
      }
    }
    const playing = app.playing && app.mode === "Loop" && app.tick >= 0;
    if (playing) {
      const step = Math.floor(app.tick / ticksPerStep(pattern)) % steps;
      g.fillStyle = recorder.on ? "rgb(244 63 94 / 30%)" : "rgb(255 255 255 / 10%)";
      g.fillRect(origin + step * cellW, HEADER_H, cellW, h - HEADER_H);
    }

    // notes: the softer, the more transparent; selected ones have an edge, those just being recorded are red
    const velW = Math.max(2, Math.min(6, cellW - 2));
    const paint = (note: Note, kind: "plain" | "selected" | "new") => {
      const [step, pitch, length, velocity] = note;
      const x = origin + step * cellW + 1;
      if (x > w || x + Math.max(velW, length * cellW) < LABEL_W) return;
      const row = low + ROWS - 1 - pitch;
      const strength = (60 + (195 * velocity) / 127) / 255;
      if (row >= 0 && row < ROWS) {
        const [y, width, height] = [HEADER_H + row * cellH + 1, Math.max(1, length * cellW - 2), cellH - 2];
        g.beginPath();
        g.roundRect(x, y, width, height, 3);
        g.fillStyle = kind === "new" ? COLOR.error : `rgb(255 255 255 / ${kind === "selected" ? strength * 0.4 : strength})`;
        g.fill();
        if (kind === "selected") {
          g.beginPath();
          g.roundRect(x + 1, y + 1, Math.max(1, width - 2), height - 2, 2);
          g.strokeStyle = COLOR.accent;
          g.lineWidth = 2;
          g.stroke();
          g.lineWidth = 1;
        }
      }
      g.fillStyle = kind === "new" ? COLOR.error : selected.size && kind === "plain" ? COLOR.dim : COLOR.accent;
      const barH = ((VEL_H - 4) * velocity) / 127;
      g.fillRect(x, h - barH, velW, barH);
    };
    for (const note of pattern.notes) if (!selected.has(note)) paint(note, "plain");
    for (const note of selected) paint(note, "selected");
    for (const note of recorder.waiting(app.track.id, app.track.current, pattern)) paint(note, "new");

    if (frame) {
      const place = (step: number, pitch: number) => [origin + step * cellW, HEADER_H + (low + ROWS - pitch) * cellH];
      const [x0, y0] = place(frame.x, frame.y);
      const [x1, y1] = place(frame.toX, clamp(frame.toY, low, low + ROWS));
      g.fillStyle = "rgb(255 255 255 / 6%)";
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeStyle = COLOR.muted;
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }

    // which part of a long pattern is in view, and where it plays
    if (shown < pattern.bars - 1e-6) {
      const scale = (w - LABEL_W) / pattern.bars;
      g.fillStyle = COLOR.dim;
      g.fillRect(LABEL_W + this.left * scale, 0, shown * scale, 2);
      if (playing) {
        g.fillStyle = COLOR.accent;
        g.fillRect(LABEL_W + ((app.tick / ticksPerBar(app.song)) % pattern.bars) * scale - 1, 0, 3, 2);
      }
    }
    g.restore();
  }
}

/** How much further a copy goes: whole beats, from one bar up whole bars. */
function span(ticks: Note[]) {
  const length = Math.max(...ticks.map((n) => n[0] + n[2])) - least(ticks, 0);
  const bar = ticksPerBar(app.song);
  const unit = length > bar ? bar : ticksPerBeat(app.song);
  return Math.ceil(length / unit) * unit;
}
