/** The piano on the page: shows what sounds and plays with the mouse or fingers. */

import type { Keys } from "./keys";
import { noteName } from "./song";
import { touch } from "./ui";
import { COLOR, View, drawText, setFont, type Context } from "./view";

const WHITE_STEPS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_STEPS: Record<number, number> = { 0: 1, 1: 3, 3: 6, 4: 8, 5: 10 }; // after which white key
const TOP = touch ? 4 : 22; // room for the hint

interface Key {
  note: number;
  x: number;
  w: number;
  h: number;
  black: boolean;
}

export class Piano extends View {
  private readonly pressed = new Map<number, number>(); // pointer -> note

  constructor(private keys: Keys) {
    super("piano");
    keys.onchange = () => this.refresh();
    const at = (e: PointerEvent) => {
      const box = this.el.getBoundingClientRect();
      return this.noteAt(e.clientX - box.left, e.clientY - box.top);
    };
    this.el.addEventListener("pointerdown", (e) => {
      const note = at(e);
      if (note === null || e.button !== 0) return;
      this.el.setPointerCapture(e.pointerId);
      this.pressed.set(e.pointerId, note);
      keys.press(note, undefined, e.timeStamp);
    });
    this.el.addEventListener("pointermove", (e) => {
      const old = this.pressed.get(e.pointerId);
      if (old === undefined || keys.hold) return;
      const note = at(e);
      if (note === null || note === old) return;
      keys.noteOff(old, e.timeStamp);
      this.pressed.set(e.pointerId, note);
      keys.noteOn(note, undefined, e.timeStamp);
    });
    const release = (e: PointerEvent) => {
      const note = this.pressed.get(e.pointerId);
      if (note === undefined) return;
      this.pressed.delete(e.pointerId);
      keys.release(note, e.timeStamp);
    };
    this.el.addEventListener("pointerup", release);
    this.el.addEventListener("pointercancel", release);
    this.el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** White keys first, then the black ones, which lie over them. */
  private layout(): Key[] {
    const octaves = this.w < 600 ? 2 : 3;
    const white = this.w / (7 * octaves);
    const height = this.h - TOP;
    const whites: Key[] = [];
    const blacks: Key[] = [];
    for (let octave = 0; octave < octaves; octave++) {
      const base = this.keys.firstNote + 12 * octave;
      WHITE_STEPS.forEach((step, i) => {
        const x = (octave * 7 + i) * white;
        whites.push({ note: base + step, x, w: white, h: height, black: false });
        if (i in BLACK_STEPS) {
          blacks.push({ note: base + BLACK_STEPS[i], x: x + white * 0.68, w: white * 0.64, h: height * 0.6, black: true });
        }
      });
    }
    return [...whites, ...blacks];
  }

  private noteAt(x: number, y: number): number | null {
    const inside = (k: Key) => k.x <= x && x < k.x + k.w && TOP <= y && y < TOP + k.h;
    return this.layout().findLast(inside)?.note ?? null;
  }

  protected draw(g: Context) {
    const { keys } = this;
    setFont(g, 10);
    if (!touch) {
      const hint = keys.hold ? "Hold: press a key again to stop it." : "Or click here.";
      drawText(g, "Play with keys A W S E D F T G Y H U J K.   X / C = octave down / up " +
        `(A is now ${noteName(keys.firstNote)}).   ${hint}`, 0, 0, COLOR.dim);
    }
    g.strokeStyle = COLOR.border;
    for (const { note, x, w, h, black } of this.layout()) {
      const idle = black ? COLOR.background : COLOR.text;
      g.fillStyle = keys.active.has(note) ? COLOR.muted : idle;
      g.beginPath();
      g.roundRect(x + 0.5, TOP, w - 1, h, 3);
      g.fill();
      g.stroke();
    }
  }
}
