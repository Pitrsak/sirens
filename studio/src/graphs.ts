/** Scope, spectrum and the light: framed graphs with a title and a reading on the right. */

import type { Analyzer } from "./analyzer";
import { COLOR, View, drawText, line, setFont, type Context } from "./view";

const MARGIN = 14;
const TOP = 34;
const DB_MIN = -90;
const F_MIN = 20;
const F_MAX = 20000;

abstract class Graph extends View {
  protected info = "";

  constructor(private title: string) {
    super("graph");
  }

  protected draw(g: Context) {
    const { w, h } = this;
    g.beginPath();
    g.roundRect(0.5, 0.5, w - 1, h - 1, 12);
    g.fillStyle = COLOR.viewport;
    g.fill();
    g.strokeStyle = COLOR.border;
    g.stroke();
    setFont(g, 9, true);
    g.letterSpacing = "1.5px";
    drawText(g, this.title, MARGIN, 12, COLOR.muted);
    g.letterSpacing = "0px";
    setFont(g, 10);
    drawText(g, this.info, w - MARGIN - g.measureText(this.info).width, 12, COLOR.muted);
    this.plot(g, MARGIN, TOP, w - 2 * MARGIN, h - TOP - MARGIN);
  }

  protected abstract plot(g: Context, x: number, y: number, w: number, h: number): void;
}

export class Scope extends Graph {
  private samples: Float32Array = new Float32Array(0);
  private ms = 0;

  constructor() {
    super("SCOPE");
  }

  show(analyzer: Analyzer) {
    this.samples = analyzer.scope();
    this.ms = analyzer.scopeMs;
    const peak = analyzer.peakDb();
    const level = peak > DB_MIN ? `peak ${peak.toFixed(1)} dB` : "silence";
    this.info = `${level}   ${this.ms.toFixed(1)} ms${peak > -0.1 ? "  CLIP" : ""}`;
    this.refresh();
  }

  protected plot(g: Context, x: number, y: number, w: number, h: number) {
    const middle = y + h / 2;
    const scale = (h / 2) * 0.9;
    for (const level of [-1, -0.5, 0.5, 1]) line(g, x, middle - level * scale, x + w, middle - level * scale, COLOR.grid);
    for (let ms = 1; ms <= this.ms; ms++) line(g, x + (w * ms) / this.ms, y, x + (w * ms) / this.ms, y + h, COLOR.grid);
    line(g, x, middle, x + w, middle, COLOR.border);
    if (this.samples.length < 2) return;
    g.beginPath();
    this.samples.forEach((s, i) =>
      g.lineTo(x + (w * i) / (this.samples.length - 1), middle - Math.max(-1.1, Math.min(1.1, s)) * scale));
    g.strokeStyle = COLOR.accent;
    g.lineWidth = 2;
    g.lineJoin = "round";
    g.stroke();
  }
}

export class Spectrum extends Graph {
  private analyzer: Analyzer | null = null;

  constructor() {
    super("SPECTRUM");
  }

  show(analyzer: Analyzer) {
    this.analyzer = analyzer;
    const peak = analyzer.peakFrequency();
    this.info = peak === null ? "silence" : `strongest ${peak.toFixed(1)} Hz`;
    this.refresh();
  }

  protected plot(g: Context, x: number, y: number, w: number, h: number) {
    const xOf = (hz: number) => x + (w * Math.log(hz / F_MIN)) / Math.log(F_MAX / F_MIN);
    const yOf = (level: number) => y + h * (level / DB_MIN);
    setFont(g, 9);
    const labels: Record<number, string> = { 100: "100", 1000: "1k", 10000: "10k" };
    for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      line(g, xOf(hz), y, xOf(hz), y + h, labels[hz] ? COLOR.border : COLOR.grid);
      if (labels[hz]) drawText(g, labels[hz], xOf(hz) + 3, y + h - 14, COLOR.dim);
    }
    for (const level of [-20, -40, -60, -80]) {
      line(g, x, yOf(level), x + w, yOf(level), COLOR.grid);
      drawText(g, String(level), x + 3, yOf(level) + 2, COLOR.dim);
    }
    if (!this.analyzer) return;
    const { spectrum } = this.analyzer;
    const curve = new Path2D();
    let first = 0;
    let last = 0;
    for (let k = 1; k < spectrum.length; k++) {
      const hz = this.analyzer.frequency(k);
      if (hz < F_MIN || hz > F_MAX) continue;
      last = xOf(hz);
      first ||= last;
      curve.lineTo(last, yOf(Math.min(0, spectrum[k])));
    }
    const area = new Path2D(curve);
    area.lineTo(last, y + h);
    area.lineTo(first, y + h);
    g.fillStyle = "rgb(255 255 255 / 7%)";
    g.fill(area);
    g.strokeStyle = COLOR.accent;
    g.lineWidth = 1.5;
    g.stroke(curve);
  }
}

export class LightView extends Graph {
  private rgb = [0, 0, 0];

  constructor() {
    super("LIGHT");
  }

  show(rgb: number[], address: number) {
    this.rgb = rgb;
    const [r, g, b] = rgb;
    this.info = `R ${r}   G ${g}   B ${b}   channels ${address}-${address + 2}`;
    this.refresh();
  }

  protected plot(g: Context, x: number, y: number, w: number, h: number) {
    g.beginPath();
    g.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.35, 0, 2 * Math.PI);
    g.fillStyle = `rgb(${this.rgb.join(" ")})`;
    g.fill();
    g.strokeStyle = COLOR.border;
    g.stroke();
  }
}
