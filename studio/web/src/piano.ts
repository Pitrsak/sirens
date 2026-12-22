/** Two octaves to play with a mouse, touch or the computer keyboard (A W S E D F ... like the desktop app). */

const KEYS = ["KeyA", "KeyW", "KeyS", "KeyE", "KeyD", "KeyF", "KeyT", "KeyG", "KeyY", "KeyH", "KeyU", "KeyJ", "KeyK"];
const BLACK = new Set([1, 3, 6, 8, 10]);
const NOTES = 25;

export class Piano {
  private low = 48;
  private held = new Map<string, number>(); // key or pointer -> pitch
  private keys: HTMLElement[] = [];

  constructor(
    root: HTMLElement,
    private play: (pitch: number, velocity: number) => void,
    private onoctave: (low: number) => void,
  ) {
    let white = 0;
    const whites = 15;
    for (let i = 0; i < NOTES; i++) {
      const key = document.createElement("div");
      const black = BLACK.has(i % 12);
      key.className = black ? "key black" : "key";
      key.dataset.index = String(i);
      key.style.left = `${((black ? white - 0.3 : white) / whites) * 100}%`;
      key.style.width = `${((black ? 0.6 : 1) / whites) * 100}%`;
      if (!black) white++;
      root.append(key);
      this.keys.push(key);
    }

    // One finger can slide across keys, several can play a chord.
    const under = (event: PointerEvent) => {
      const index = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)?.dataset.index;
      return index === undefined ? null : this.low + Number(index);
    };
    root.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      root.setPointerCapture(event.pointerId);
      this.press(`pointer ${event.pointerId}`, under(event));
    });
    root.addEventListener("pointermove", (event) => {
      const id = `pointer ${event.pointerId}`;
      if (this.held.has(id)) this.press(id, under(event));
    });
    for (const type of ["pointerup", "pointercancel"] as const) {
      root.addEventListener(type, (event) => this.release(`pointer ${event.pointerId}`));
    }

    addEventListener("keydown", (event) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || typing(event)) return;
      const index = KEYS.indexOf(event.code);
      if (index >= 0) this.press(event.code, this.low + index);
      else if (event.code === "KeyX") this.shift(-12);
      else if (event.code === "KeyC") this.shift(12);
    });
    addEventListener("keyup", (event) => this.release(event.code));
    addEventListener("blur", () => this.releaseAll());
  }

  releaseAll() {
    for (const id of [...this.held.keys()]) this.release(id);
  }

  private shift(by: number) {
    const low = this.low + by;
    if (low < 12 || low > 96) return;
    this.releaseAll();
    this.low = low;
    this.onoctave(low);
  }

  private press(id: string, pitch: number | null) {
    if (pitch === this.held.get(id)) return;
    this.release(id);
    if (pitch === null) return;
    this.held.set(id, pitch);
    this.play(pitch, 100);
    this.keys[pitch - this.low]?.classList.add("down");
  }

  private release(id: string) {
    const pitch = this.held.get(id);
    if (pitch === undefined) return;
    this.held.delete(id);
    if ([...this.held.values()].includes(pitch)) return; // another finger holds it
    this.play(pitch, 0);
    this.keys[pitch - this.low]?.classList.remove("down");
  }
}

export function typing(event: Event): boolean {
  return event.target instanceof HTMLSelectElement || (event.target instanceof HTMLInputElement && event.target.type === "text");
}
