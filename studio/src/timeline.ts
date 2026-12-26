/**
 * The song: a row for each track, a column for each bar, automation at the bottom.
 * Click a bar number = start there; a name = select the track; S = solo; M = mute; a row = place or remove
 * the pattern being edited; the bottom row = draw the chosen slider.
 */

import { BLOCKS, DUCK, INSTRUMENT, MIX, fromUnit, kindOf, toUnit, type Param } from "./catalog";
import { MIXER, app } from "./state";
import { audible, patternLabel, ticksPerBar, type Track, type Values } from "./song";
import { drag, h, touch, wheelSteps } from "./ui";
import { COLOR, View, drawText, line, setFont, type Context } from "./view";

const HEADER_H = 22;
const ROW_H = 30;
const LANE_H = 80;
const MIN_BAR_W = 14;
const WHEEL_BARS = 4;
const MIN_ROWS = 5;
const MAX_SHARE = 0.48; // of the window; more tracks scroll
const BUTTON_W = touch ? 26 : 20; // S and M

/** The slider whose automation is shown. */
export function laneOf(): { param: Param; points: Values; set: (points: Values) => void } | null {
  if (!app.lane) return null;
  const { owner, label } = app.lane;
  const block = app.track.blocks.find((b) => b.id === owner);
  if (owner && owner !== MIXER && !block) return null;
  const params = block ? kindOf(BLOCKS, block.block).params : owner === MIXER ? [...MIX, ...DUCK] : INSTRUMENT;
  const { automation } = block ?? (owner === MIXER ? app.track.mix : app.track);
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
  /** The canvas and, over the track names, a strip that scrolls the tracks. */
  readonly box: HTMLElement;
  private readonly names = h("div", { class: "tracks" });
  private rows = 1; // how many tracks fit
  private top = 0; // how far the tracks are scrolled (px)
  private shownTrack = 0;
  private firstBar = 0;
  private brush: { track: Track; name: string | null; last: number } | null = null;
  private scrollFrom: { x: number; bar: number } | null = null;

  constructor() {
    super("bars");
    this.box = h("div", { class: "timeline" }, this.el, this.names);
    this.connectNames();
    addEventListener("resize", () => this.fit());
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
      if (this.visible >= app.song.bars) {
        // all bars fit, so the wheel can only mean the tracks
        this.names.dispatchEvent(new WheelEvent("wheel", { deltaY: e.deltaY }));
        if (this.maxTop) e.preventDefault();
        return;
      }
      e.preventDefault();
      scroll(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY);
    }, { passive: false });
  }

  /** Click a name, S or M; drag or turn the wheel to scroll when there are many tracks. */
  private connectNames() {
    const { names } = this;
    let from: { y: number; top: number } | null = null;
    const timeline = this;
    drag(names, {
      get vertical() {
        return timeline.maxTop > 0;
      },
      down: (x, y, tap) => {
        from = { y, top: this.top };
        if (tap || !touch) this.clickName(x, y);
      },
      move: (_x, y) => this.scrollRows(from!.top + from!.y - y),
    });
    const wheel = wheelSteps(30, (steps) => this.scrollRows(this.top + Math.sign(steps) * ROW_H));
    names.addEventListener("wheel", (e) => {
      if (!this.maxTop) return;
      e.preventDefault();
      wheel(e.deltaY);
    }, { passive: false });
  }

  private clickName(x: number, y: number) {
    const track = app.song.tracks[Math.floor((y + this.top) / ROW_H)];
    if (!track) return;
    const fromRight = this.nameW - x;
    if (fromRight > 2 * BUTTON_W + 4) return app.select(track);
    if (fromRight > BUTTON_W + 4) track.mix.solo = !track.mix.solo;
    else track.muted = !track.muted;
    app.changed();
    app.refresh();
  }

  private get maxTop() {
    return Math.max(0, app.song.tracks.length - this.rows) * ROW_H;
  }

  private scrollRows(top: number) {
    this.top = Math.max(0, Math.min(top, this.maxTop));
    this.refresh();
  }

  /** The height follows the number of tracks, up to a part of the window. */
  fit() {
    const { tracks } = app.song;
    const fixed = HEADER_H + LANE_H + 16;
    this.rows = Math.min(tracks.length, Math.max(MIN_ROWS, Math.floor((innerHeight * MAX_SHARE - fixed) / ROW_H)));
    this.box.style.height = `${fixed + this.rows * ROW_H}px`;
    Object.assign(this.names.style, {
      top: `${HEADER_H}px`, height: `${this.rows * ROW_H}px`, width: `${this.nameW}px`,
      touchAction: this.maxTop ? "none" : "pan-y",
    });
    if (app.track.id !== this.shownTrack) {
      this.shownTrack = app.track.id;
      const y = tracks.indexOf(app.track) * ROW_H;
      this.top = Math.max(y - (this.rows - 1) * ROW_H, Math.min(this.top, y));
    }
    this.scrollRows(this.top);
  }

  private get nameW() {
    return this.box.clientWidth < 600 ? 112 : 146;
  }

  private get laneTop() {
    return HEADER_H + this.rows * ROW_H + 8;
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
    const track = y < HEADER_H + this.rows * ROW_H && app.song.tracks[Math.floor((y - HEADER_H + this.top) / ROW_H)];
    if (!track || bar === null) return false;
    this.brush = { track, name: track.arrangement[bar] === track.current ? null : track.current, last: bar };
    this.place(bar);
    return true;
  }

  private place(bar: number | null) {
    if (bar === null || !this.brush) return;
    const { track, name, last } = this.brush;
    // a fast mouse jumps over bars
    for (let b = Math.min(bar, last); b <= Math.max(bar, last); b++) {
      if (name === null) delete track.arrangement[b];
      else track.arrangement[b] = name;
    }
    this.brush.last = bar;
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
    const playBar = Math.floor(app.tick / ticksPerBar(app.song));
    if (playing && (playBar < this.firstBar || playBar >= this.firstBar + visible)) this.firstBar = playBar;
    this.firstBar = Math.max(0, Math.min(this.firstBar, bars - visible));
    const end = Math.min(bars, this.firstBar + visible + 1);

    const rowsH = this.rows * ROW_H;
    const inRows = (x: number, width: number, paint: () => void) => {
      g.save();
      g.beginPath();
      g.rect(x, HEADER_H, width, rowsH);
      g.clip();
      paint();
      g.restore();
    };
    const visibleRows = tracks.map((track, row) => ({ track, y: HEADER_H + row * ROW_H - this.top }))
      .filter(({ y }) => y > HEADER_H - ROW_H && y < HEADER_H + rowsH);
    inRows(0, w, () => {
      g.fillStyle = COLOR.track;
      for (const { track, y } of visibleRows) if (track === app.track) g.fillRect(0, y, w, ROW_H);
    });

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
    inRows(nameW, w - nameW, () => visibleRows.forEach(({ track, y }) => {
      g.fillStyle = audible(app.song, track) ? COLOR.fillHot : COLOR.track;
      for (let bar = this.firstBar; bar < end; ) {
        const id = track.arrangement[bar];
        const from = bar++;
        if (!id) continue;
        while (bar < end && track.arrangement[bar] === id) bar++;
        const [x, width] = [this.xOf(from) + 1, (bar - from) * barW - 1];
        g.fillRect(x, y + 4, width, ROW_H - 8);
        g.save();
        g.beginPath();
        g.rect(x, y, width - 2, ROW_H);
        g.clip();
        drawText(g, patternLabel(track, id), x + 3, y + 8, audible(app.song, track) ? COLOR.text : COLOR.dim);
        g.restore();
      }
    }));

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
      const x = this.xOf(app.tick / ticksPerBar(app.song));
      line(g, x, 0, x, h, COLOR.accent);
    }
    g.restore();

    // which part of the song is in view
    if (visible < bars) {
      g.fillStyle = COLOR.dim;
      g.fillRect(nameW + ((w - nameW) * this.firstBar) / bars, 0, ((w - nameW) * visible) / bars, 2);
    }

    inRows(0, nameW - 2 * BUTTON_W - 8, () => visibleRows.forEach(({ track, y }) => {
      setFont(g, 11, track === app.track);
      drawText(g, track.name, 10, y + 8, audible(app.song, track) ? COLOR.text : COLOR.dim);
    }));
    inRows(0, nameW, () => visibleRows.forEach(({ track, y }) => {
      setFont(g, 10, true);
      drawText(g, "S", nameW - 2 * BUTTON_W, y + 8, track.mix.solo ? COLOR.accent : COLOR.dim);
      drawText(g, "M", nameW - BUTTON_W, y + 8, track.muted ? COLOR.error : COLOR.dim);
    }));
    // which of the tracks are in view
    if (this.maxTop) {
      const scale = rowsH / (tracks.length * ROW_H);
      g.fillStyle = COLOR.dim;
      g.fillRect(0, HEADER_H + this.top * scale, 2, rowsH * scale);
    }
    line(g, 0, laneTop - 4, w, laneTop - 4, COLOR.border);
    setFont(g, 10);
    drawText(g, lane ? `Auto: ${lane.param.label}` : "Automation", 10, laneTop + 4, COLOR.muted);
  }
}
