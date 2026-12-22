/** Song tab: patterns with notes, the timeline and automation. */

import { BLOCKS, INSTRUMENT, kindOf } from "../catalog";
import { confirm, message } from "../dialogs";
import { TAIL } from "../export";
import { PatternView } from "../pattern";
import {
  GRIDS, MAX_BARS, MAX_TRACKS, MIN_BARS, PATTERN_NAMES, barsToSeconds, clock, newPattern, newTrack, readSong, setGrid,
  stepsOf, type Track,
} from "../song";
import { app } from "../state";
import { Timeline } from "../timeline";
import { Sidebar, h, touch } from "../ui";

const BAR_CHOICES = [1, 2, 4];
const GRID_NAMES = ["16ths", "8th triplets", "16th triplets", "Fine"];

export function songPage(onexport: () => void) {
  const preview = (pitch: number) => {
    const { id } = app.track;
    app.note(pitch, 100, id);
    setTimeout(() => app.note(pitch, 0, id), 200);
  };
  const pattern = new PatternView(preview);
  const timeline = new Timeline();
  const panel = new Sidebar();
  const el = h("main", {}, h("div", { class: "content" }, pattern.box, timeline.el), panel.el);
  let exportText = "Export WAV saves the song from bar 1 to the end of the last used bar, " +
    `plus ${TAIL} s to ring out.`;
  let exportNote: HTMLElement;

  function rebuilt() {
    app.changed();
    app.refresh();
  }

  function addTrack(track: Track) {
    app.song.tracks.push(track);
    app.changed();
    app.select(track);
  }

  function duplicate() {
    if (app.song.tracks.length >= MAX_TRACKS) {
      return void message("Duplicate track", `The song can have at most ${MAX_TRACKS} tracks.`);
    }
    // reading it as a file gives everything new ids; in the timeline it starts empty
    const [copy] = readSong({ tracks: [structuredClone(app.track)] }).tracks;
    addTrack({ ...copy, name: `${app.track.name} copy`, muted: app.track.muted, arrangement: {} });
  }

  async function remove() {
    const { song, track } = app;
    if (song.tracks.length === 1) return message("Remove track", "The song needs at least one track.");
    if (!(await confirm("Remove track", `Remove ${track.name} with its instrument and patterns?`, "Remove"))) return;
    song.tracks.splice(song.tracks.indexOf(track), 1);
    app.changed();
    app.select(song.tracks[0]);
  }

  /** All sliders that can move with the song. */
  function lanes() {
    const { blocks } = app.track;
    const owners = [{ id: 0, name: "Envelope", params: INSTRUMENT }, ...blocks.map((block) => {
      const same = blocks.filter((b) => b.block === block.block);
      const name = same.length === 1 ? block.block : `${block.block} ${same.indexOf(block) + 1}`;
      return { id: block.id, name, params: kindOf(BLOCKS, block.block).params };
    })];
    return owners.flatMap(({ id, name, params }) =>
      params.filter((p) => !p.choices).map((p) => ({ owner: id, label: p.label, text: `${name}: ${p.label}` })));
  }

  function refresh() {
    const { song, track } = app;
    const edited = track.patterns[track.current];
    const notesChanged = () => {
      app.changed();
      pattern.refresh();
    };
    panel.rebuild(() => {
      panel.group("Playback");
      panel.choice("Mode", ["Loop", "Song"], app.mode === "Loop" ? 0 : 1, (i) => {
        const { playing } = app;
        app.stop();
        app.mode = i ? "Song" : "Loop";
        if (playing) app.play();
        pattern.refresh();
        timeline.refresh();
      }, "Loop repeats the pattern each track is editing. Song plays the timeline." +
        (touch ? "" : " Space starts and stops."));
      const showDuration = () => {
        duration.textContent =
          `${song.bars} bars at ${song.tempo.toFixed(0)} bpm = ${clock(barsToSeconds(song, song.bars))} min`;
      };
      panel.slider({ label: "Tempo", lo: 40, hi: 200, def: song.tempo, unit: "bpm", step: 1 }, song.tempo, (bpm) => {
        song.tempo = bpm;
        app.changed();
        showDuration();
      });
      panel.slider({
        label: "Song length", lo: MIN_BARS, hi: MAX_BARS, def: 32, unit: "bars", step: 4,
        help: "How many bars the timeline has. If they don't fit, " + (touch
          ? "drag the bar numbers to scroll in time."
          : "the mouse wheel over the timeline scrolls in time."),
      }, song.bars, (bars) => {
        song.bars = bars;
        if (app.startBar >= bars) app.setStart(bars - 1);
        app.changed();
        showDuration();
        timeline.refresh();
      });
      const duration = panel.note("");
      showDuration();
      panel.button("Export WAV", onexport);
      exportNote = panel.note(exportText);

      panel.group(track.name,
        [track.muted ? "Unmute" : "Mute", () => {
          track.muted = !track.muted;
          rebuilt();
        }],
        ["Duplicate", duplicate],
        ["Remove", remove]);
      panel.choice("Pattern", PATTERN_NAMES, PATTERN_NAMES.indexOf(track.current), (i) => {
        track.current = PATTERN_NAMES[i];
        rebuilt();
      }, touch
        ? "Tap the grid to add a note, drag sideways to make it longer, tap a note to delete it. Drag the note " +
          "names to scroll the pitch. The Vel strip below the grid makes notes louder (higher bar) or softer."
        : "Click in the grid to add a note, drag to make it longer, click a note to delete it. Mouse wheel scrolls " +
          "the pitch. Drag in the Vel strip below the grid to make notes louder (higher bar) or softer.");
      panel.choice("Length", BAR_CHOICES.map((b) => `${b} bar`), BAR_CHOICES.indexOf(edited.bars), (i) => {
        edited.bars = BAR_CHOICES[i];
        edited.notes = edited.notes.filter((n) => n[0] < stepsOf(edited));
        notesChanged();
      });
      panel.choice("Grid", GRID_NAMES, GRIDS.indexOf(edited.grid), (i) => {
        setGrid(edited, GRIDS[i]);
        notesChanged();
      }, "How finely each beat is split. 16ths: 4 equal parts. Triplets split each beat into 3 (or 6) equal parts " +
        "instead of 4: the rolling, swung feel. Fine: 12 parts, for lines played loosely by hand. " +
        "Changing it moves existing notes to the nearest new column.");
      panel.button("Clear pattern", () => {
        track.patterns[track.current] = newPattern(edited.bars, edited.grid);
        rebuilt();
      });
      if (song.tracks.length < MAX_TRACKS) {
        panel.button("Add track", () => addTrack(newTrack(`Track ${song.tracks.length + 1}`)));
      }

      panel.group("Automation");
      const options = lanes();
      const shown = options.findIndex(({ owner, label }) => owner === app.lane?.owner && label === app.lane.label);
      if (shown < 0) app.lane = null;
      panel.dropdown("Slider", ["None", ...options.map((o) => o.text)], shown + 1, (i) => {
        app.lane = i ? options[i - 1] : null;
        timeline.refresh();
      }, "Draw how it changes over the song in the bottom row of the timeline (" +
        (touch ? "tap or drag sideways; hold removes a point" : "click or drag; right-click removes a point") +
        "). Plays in Song mode.");
      panel.note("Click the bar numbers above the timeline to choose where Song mode starts.");
    });
    timeline.fit();
    pattern.refresh();
    timeline.refresh();
  }

  function showExport(text: string) {
    exportText = text;
    exportNote.textContent = text;
  }

  function tick() {
    if (!app.playing) return;
    pattern.refresh();
    timeline.refresh();
  }

  /** The player stopped or started: the playhead goes away or appears. */
  function playerChanged() {
    pattern.refresh();
    timeline.refresh();
  }

  return { el, refresh, tick, showExport, playerChanged };
}
