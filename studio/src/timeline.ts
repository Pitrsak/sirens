/**
 * The song: a row for each track, a column for each bar, automation at the bottom.
 * Click a bar number = start there; a name = select the track; M = mute; a row = place or remove
 * the pattern being edited; the bottom row = draw the chosen slider.
 */

import { BLOCKS, INSTRUMENT, fromUnit, kindOf, toUnit, type Param } from "./catalog";
import { app } from "./state";
import { TICKS_PER_BAR, type Track, type Values } from "./song";
import { drag, wheelSteps } from "./ui";
import { COLOR, View, drawText, line, setFont, type Context } from "./view";

const HEADER_H = 22;
const ROW_H = 30;
const LANE_H = 80;
const MIN_BAR_W = 14;
const WHEEL_BARS = 4;

/** The slider whose automation is shown. */
export function laneOf(): { param: Param; points: Values; set: (points: Values) => void } | null {
  if (!app.lane) return null;
  const { owner, label } = app.lane;
  const block = app.track.blocks.find((b) => b.id === owner);
  if (owner && !block) return null;
  const params = block ? kindOf(BLOCKS, block.block).params : INSTRUMENT;
  const { automation } = block ?? app.track;
  return {
    param: params.find((p) => p.label === label)!,
    points: automation[label] ?? {},
    set: (points) => {
      if (Object.keys(points).length) automation[label] = points;
      else delete automation[label];
    },
  };
}

export class Timeline extends View {
  private firstBar = 0;
  private brush: { track: Track; name: string | null } | null = null;
  private scrollFrom: { x: number; bar: number } | null = null;

  constructor() {
    super("timeline");
    drag(this.el, {
      down: (x, y, tap) => this.down(x, y, tap),
      move: (x, y) => {
        if (this.scrollFrom) this.scrollTo(this.scrollFrom.bar + Math.round((this.scrollFrom.x - x) / this.barW));
        else if (this.brush) this.place(this.barAt(x));
        else this.setPoint(x, y);
      },
      up: () => (this.brush = this.scrollFrom = null),
      second: (x, y) => this.removePoint(x, y),
    });
    const scroll = wheelSteps(50, (steps) => this.scrollTo(this.firstBar + steps * WHEEL_BARS));
    this.el.addEventListener("wheel", (e) => {
      if (this.visible >= app.song.bars) return;
      e.preventDefault();
      scroll(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY);
    }, { passive: false });
  }

  /** The height follows the number of tracks. */
  fit() {
    this.el.style.height = `${this.laneTop + LANE_H + 8}px`;
  }

  private get nameW() {
    return this.w < 600 ? 92 : 130;
  }

  private get laneTop() {
    return HEADER_H + app.song.tracks.length * ROW_H + 8;
  }

  private get barW() {
    return Math.max(MIN_BAR_W, (this.w - this.nameW) / app.song.bars);
  }

  /** How many whole bars fit. */
  private get visible() {
    return Math.max(1, Math.floor((this.w - this.nameW) / this.barW + 1e-6));
  }

  private scrollTo(bar: number) {
    this.firstBar = Math.max(0, Math.min(bar, app.song.bars - this.visible));
    this.refresh();
  }

  private xOf(bar: number) {
    return this.nameW + (bar - this.firstBar) * this.barW;
  }

  private barAt(x: number): number | null {
    const bar = this.firstBar + Math.floor((x - this.nameW) / this.barW);
    return x >= this.nameW && bar < app.song.bars ? bar : null;
  }

  private down(x: number, y: number, tap: boolean): boolean {
    const bar = this.barAt(x);
    if (y < HEADER_H) {
      // a finger dragged along the bar numbers scrolls, there is no wheel
      if (!tap && matchMedia("(pointer: coarse)").matches) this.scrollFrom = { x, bar: this.firstBar };
      else if (bar !== null) app.setStart(bar);
      this.refresh();
      return true;
    }
    if (y >= this.laneTop) {
      this.setPoint(x, y);
      return true;
    }
    const track = app.song.tracks[Math.floor((y - HEADER_H) / ROW_H)];
    if (!track) return false;
    if (x < this.nameW) {
      if (x > this.nameW - 28) {
        track.muted = !track.muted;
        app.changed();
      }
      if (x <= this.nameW - 28 || track === app.track) app.select(track);
      this.refresh();
      return false;
    }
    if (bar === null) return false;
    this.brush = { track, name: track.arrangement[bar] === track.current ? null : track.current };
    this.place(bar);
    return true;
  }

  private place(bar: number | null) {
    if (bar === null || !this.brush) return;
    const { track, name } = this.brush;
    if (name === null) delete track.arrangement[bar];
    else track.arrangement[bar] = name;
    app.changed();
    this.refresh();
  }

  private setPoint(x: number, y: number) {
    const lane = laneOf();
    const bar = this.barAt(x);
    if (!lane || bar === null) return;
    lane.set({ ...lane.points, [bar]: fromUnit(lane.param, 1 - (y - this.laneTop) / LANE_H) });
    app.changed();
    this.refresh();
  }

  private removePoint(x: number, y: number) {
    const lane = laneOf();
    const bar = this.barAt(x);
    if (!lane || bar === null || y < this.laneTop) return;
    const { [bar]: _, ...rest } = lane.points;
    lane.set(rest);
    app.changed();
    this.refresh();
  }

  protected draw(g: Context) {
    const { w, h, nameW, barW, laneTop, visible } = this;
    const { tracks, bars } = app.song;
    g.fillStyle = COLOR.viewport;
    g.fillRect(0, 0, w, h);

    // while playing, turn the page when the player leaves it
    const playing = app.playing && app.mode === "Song";
    const playBar = Math.floor(app.tick / TICKS_PER_BAR);
    if (playing && (playBar < this.firstBar || playBar >= this.firstBar + visible)) this.firstBar = playBar;
    this.firstBar = Math.max(0, Math.min(this.firstBar, bars - visible));
    const end = Math.min(bars, this.firstBar + visible + 1);

    const selected = tracks.indexOf(app.track);
    g.fillStyle = COLOR.track;
    g.fillRect(0, HEADER_H + selected * ROW_H, w, ROW_H);

    // everything that belongs to bars stays right of the names
    g.save();
    g.beginPath();
    g.rect(nameW, 0, w - nameW, h);
    g.clip();
    setFont(g, 9);
    for (let bar = this.firstBar; bar < end; bar++) {
      const x = this.xOf(bar);
      line(g, x, HEADER_H, x, h, bar % 4 ? COLOR.grid : COLOR.border);
      if (bar % 4 === 0) drawText(g, String(bar + 1), x + 3, 4, COLOR.dim);
    }
    g.fillStyle = COLOR.muted;
    g.fillRect(this.xOf(app.startBar), HEADER_H - 4, barW, 3);

    setFont(g, 10, true);
    tracks.forEach((track, row) => {
      const y = HEADER_H + row * ROW_H;
      for (let bar = this.firstBar; bar < end; bar++) {
        const name = track.arrangement[bar];
        if (!name) continue;
        const x = this.xOf(bar);
        const continues = track.arrangement[bar - 1] === name && bar > this.firstBar;
        g.fillStyle = track.muted ? COLOR.dim : COLOR.fillHot;
        g.fillRect(x + (continues ? 0 : 1), y + 4, barW - (continues ? 0 : 1), ROW_H - 8);
        if (!continues) drawText(g, name, x + 4, y + 8, COLOR.text);
      }
    });

    const lane = laneOf();
    if (lane) {
      const points = Object.entries(lane.points).map(([bar, value]): [number, number] => [Number(bar), value])
        .filter(([bar]) => bar < bars).sort((a, b) => a[0] - b[0])
        .map(([bar, value]): [number, number] =>
          [this.xOf(bar) + 3, laneTop + LANE_H * (1 - toUnit(lane.param, value))]);
      g.beginPath();
      points.forEach(([x, y]) => g.lineTo(x, y));
      g.strokeStyle = COLOR.muted;
      g.stroke();
      g.fillStyle = COLOR.accent;
      for (const [x, y] of points) {
        g.beginPath();
        g.arc(x, y, 3, 0, 2 * Math.PI);
        g.fill();
      }
    }
    if (playing) {
      const x = this.xOf(app.tick / TICKS_PER_BAR);
      line(g, x, 0, x, h, COLOR.accent);
    }
    g.restore();

    // which part of the song is in view
    if (visible < bars) {
      g.fillStyle = COLOR.dim;
      g.fillRect(nameW + ((w - nameW) * this.firstBar) / bars, 0, ((w - nameW) * visible) / bars, 2);
    }

    tracks.forEach((track, row) => {
      const y = HEADER_H + row * ROW_H;
      g.save();
      g.beginPath();
      g.rect(0, y, nameW - 24, ROW_H);
      g.clip();
      setFont(g, 11, track === app.track);
      drawText(g, track.name, 10, y + 8, track.muted ? COLOR.dim : COLOR.text);
      g.restore();
      setFont(g, 10, true);
      drawText(g, "M", nameW - 20, y + 8, track.muted ? COLOR.error : COLOR.dim);
    });
    line(g, 0, laneTop - 4, w, laneTop - 4, COLOR.border);
    setFont(g, 10);
    drawText(g, lane ? `Auto: ${lane.param.label}` : "Automation", 10, laneTop + 4, COLOR.muted);
  }
}
