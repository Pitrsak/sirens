/** Drawing on canvas: a sharp picture on any screen, redrawn only when something changed. */

import { h } from "./ui";

export const COLOR = {
  background: "#09090b",
  viewport: "#040508",
  border: "#242428",
  grid: "#1c1c20",
  text: "#f4f4f5",
  muted: "#a1a1aa",
  dim: "#5a5a62",
  accent: "#ffffff",
  error: "#f43f5e",
  track: "#1e1e20",
  fillHot: "#4a4a50",
};

const FAMILY = getComputedStyle(document.documentElement).getPropertyValue("--font");

export type Context = CanvasRenderingContext2D;

export function setFont(g: Context, size: number, bold = false) {
  g.font = `${bold ? "bold " : ""}${size}px ${FAMILY}`;
}

/** Text with its top left corner at x, y. Returns its width. */
export function drawText(g: Context, text: string, x: number, y: number, colour: string): number {
  g.fillStyle = colour;
  const { width, fontBoundingBoxAscent } = g.measureText(text);
  g.fillText(text, x, y + fontBoundingBoxAscent);
  return width;
}

export function line(g: Context, x0: number, y0: number, x1: number, y1: number, colour: string) {
  g.strokeStyle = colour;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

export abstract class View {
  readonly el: HTMLCanvasElement;
  protected w = 0;
  protected h = 0;
  private waiting = false;

  constructor(className: string) {
    this.el = h("canvas", { class: className });
    new ResizeObserver(() => {
      this.w = this.el.clientWidth;
      this.h = this.el.clientHeight;
      this.refresh();
    }).observe(this.el);
  }

  /** Draws again with the next frame. */
  refresh() {
    if (this.waiting) return;
    this.waiting = true;
    requestAnimationFrame(() => {
      this.waiting = false;
      this.paint();
    });
  }

  private paint() {
    if (!this.w || !this.h) return;
    const { el, w, h: height } = this;
    const [pw, ph] = [Math.round(w * devicePixelRatio), Math.round(height * devicePixelRatio)];
    if (el.width !== pw || el.height !== ph) [el.width, el.height] = [pw, ph];
    const g = el.getContext("2d")!;
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    g.clearRect(0, 0, w, height);
    g.lineWidth = 1;
    this.draw(g);
  }

  protected abstract draw(g: Context): void;
}
