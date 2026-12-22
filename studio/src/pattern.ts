/**
 * Editor of a pattern: rows are pitches, columns steps. Click adds a note, dragging makes it longer,
 * a click on a note deletes it. The strip at the bottom sets how hard notes are hit.
 */

import { app } from "./state";
import { BEATS_PER_BAR, TICKS_PER_BAR, noteAt, noteName, stepsOf, type Note } from "./song";
import { drag, h, wheelSteps } from "./ui";
import { COLOR, View, drawText, line, setFont, type Context } from "./view";

const ROWS = 24;
const LABEL_W = 44;
const HEADER_H = 20;
const VEL_H = 44;
const VEL_GAP = 6;
const BLACK = [1, 3, 6, 8, 10];

export class PatternView extends View {
  /** The canvas and, over the note names, a strip that scrolls the pitch by dragging. */
  readonly box: HTMLElement;
  private note: Note | null = null; // being made longer
  private velocity = false; // dragging in the Vel strip

  constructor(private preview: (pitch: number) => void) {
    super("editor");
    drag(this.el, {
      down: (x, y) => this.down(x, y),
      move: (x, y) => this.move(x, y),
      up: () => {
        this.note = null;
        this.velocity = false;
      },
    });
    const scroll = wheelSteps(30, (steps) => this.scroll(-Math.sign(steps)));
    this.el.addEventListener("wheel", (e) => {
      e.preventDefault();
      scroll(e.deltaY);
    }, { passive: false });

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
    this.box = h("div", { class: "pattern" }, this.el, names);
  }

  private get pattern() {
    return app.track.patterns[app.track.current];
  }

  private scroll(rows: number) {
    app.track.view_low = Math.min(127 - ROWS, Math.max(0, app.track.view_low + rows));
    app.version++;
    this.refresh();
  }

  private get velTop() {
    return this.h - VEL_H;
  }

  private cell(): [number, number] {
    return [(this.w - LABEL_W) / stepsOf(this.pattern), (this.velTop - VEL_GAP - HEADER_H) / ROWS];
  }

  private stepAt(x: number) {
    return Math.floor((x - LABEL_W) / this.cell()[0]);
  }

  private down(x: number, y: number): boolean {
    if (x < LABEL_W) return false;
    if (y >= this.velTop) {
      this.velocity = true;
      this.setVelocity(x, y);
      return true;
    }
    const step = this.stepAt(x);
    const row = Math.floor((y - HEADER_H) / this.cell()[1]);
    if (row < 0 || row >= ROWS || step >= stepsOf(this.pattern)) return false;
    const pitch = app.track.view_low + ROWS - 1 - row;
    const { notes } = this.pattern;
    const note = noteAt(this.pattern, step, pitch);
    if (note) {
      notes.splice(notes.indexOf(note), 1);
    } else {
      this.note = [step, pitch, 1, 100];
      notes.push(this.note);
      this.preview(pitch);
    }
    this.changed();
    return true;
  }

  private move(x: number, y: number) {
    if (this.velocity) return this.setVelocity(x, y);
    if (!this.note) return;
    const end = Math.min(Math.max(this.stepAt(x), this.note[0]), stepsOf(this.pattern) - 1);
    const length = end - this.note[0] + 1;
    if (length === this.note[2]) return;
    this.note[2] = length;
    this.changed();
  }

  /** All notes that start at the step under the mouse, by its height in the strip. */
  private setVelocity(x: number, y: number) {
    const unit = Math.min(1, Math.max(0, 1 - (y - this.velTop) / VEL_H));
    for (const note of this.pattern.notes) if (note[0] === this.stepAt(x)) note[3] = Math.round(1 + unit * 126);
    this.changed();
  }

  private changed() {
    app.changed();
    this.refresh();
  }

  protected draw(g: Context) {
    const { w, h, pattern, velTop } = this;
    const [cellW, cellH] = this.cell();
    const low = app.track.view_low;
    const bottom = HEADER_H + ROWS * cellH;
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

    // columns: steps faint, beats stronger, bars strongest
    const perBeat = pattern.grid / BEATS_PER_BAR;
    const every = pattern.grid === 48 ? 3 : 1; // the fine grid only shows 16ths, all lines would be grey mush
    for (let step = 0; step <= stepsOf(pattern); step += every) {
      const x = LABEL_W + step * cellW;
      const colour = step % pattern.grid === 0 ? COLOR.dim : step % perBeat === 0 ? COLOR.border : COLOR.grid;
      line(g, x, HEADER_H, x, bottom, colour);
      line(g, x, velTop, x, h, colour);
      if (step % perBeat === 0 && step < stepsOf(pattern)) {
        const beat = step / perBeat;
        drawText(g, `${Math.floor(beat / BEATS_PER_BAR) + 1}.${(beat % BEATS_PER_BAR) + 1}`, x + 3, 3, COLOR.dim);
      }
    }
    line(g, LABEL_W, velTop, w, velTop, COLOR.border);
    drawText(g, "Vel", 6, velTop + (VEL_H - 12) / 2, COLOR.dim);

    if (app.playing && app.mode === "Loop") {
      const step = Math.floor(app.tick / (TICKS_PER_BAR / pattern.grid)) % stepsOf(pattern);
      g.fillStyle = "rgb(255 255 255 / 10%)";
      g.fillRect(LABEL_W + step * cellW, HEADER_H, cellW, h - HEADER_H);
    }

    // notes: the softer, the more transparent
    const barW = Math.max(2, Math.min(6, cellW - 2));
    for (const [step, pitch, length, velocity] of pattern.notes) {
      const x = LABEL_W + step * cellW + 1;
      const row = low + ROWS - 1 - pitch;
      if (row >= 0 && row < ROWS) {
        g.beginPath();
        g.roundRect(x, HEADER_H + row * cellH + 1, Math.max(1, length * cellW - 2), cellH - 2, 3);
        g.fillStyle = `rgb(255 255 255 / ${(60 + (195 * velocity) / 127) / 255})`;
        g.fill();
      }
      g.fillStyle = COLOR.accent;
      const barH = ((VEL_H - 4) * velocity) / 127;
      g.fillRect(x, h - barH, barW, barH);
    }
  }
}
