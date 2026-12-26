/** Song tab: patterns with notes, the timeline and automation. */

import { BLOCKS, DUCK, INSTRUMENT, MIX, kindOf } from "../catalog";
import { askMeter, confirm, message } from "../dialogs";
import { TAIL } from "../export";
import { PatternView } from "../pattern";
import {
  GRIDS, MAX_BARS, MIN_BARS, PATTERN_BARS, addPattern, barsToSeconds, clock, gridsFor, newPattern, newTrack, notesOutside,
  patternIds, patternLabel, readSong, removePattern, setGrid, setMeter, stepsOf, type Meter, type Track,
} from "../song";
import { CLICKS, recorder } from "../recorder";
import { MIXER, app } from "../state";
import { Timeline } from "../timeline";
import { Sidebar, h, touch } from "../ui";

const GRID_NAMES = ["16ths", "8th triplets", "16th triplets", "Fine"]; // of GRIDS
const METERS = ["2/4", "3/4", "4/4", "5/4", "6/8", "7/8", "9/8", "12/8"];
const OTHER = "Other...";

export function songPage(onexport: () => void) {
  const preview = (pitch: number) => {
    const { id } = app.track;
    app.note(pitch, 100, id);
    setTimeout(() => app.note(pitch, 0, id), 200);
  };
  const pattern = new PatternView(preview);
  const timeline = new Timeline();
  const panel = new Sidebar();
  const el = h("main", {}, h("div", { class: "content" }, pattern.box, timeline.box), panel.el);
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
    // reading it as a file gives everything new ids; in the timeline it starts empty
    const [copy] = readSong({ ...app.song, tracks: [structuredClone(app.track)] }).tracks;
    copy.mix.duck_by = app.track.mix.duck_by;
    copy.mix.solo = app.track.mix.solo;
    addTrack({ ...copy, name: `${app.track.name} copy`, muted: app.track.muted, arrangement: {} });
  }

  async function remove() {
    const { song, track } = app;
    if (song.tracks.length === 1) return message("Remove track", "The song needs at least one track.");
    if (!(await confirm("Remove track", `Remove ${track.name} with its instrument and patterns?`, "Remove"))) return;
    const at = song.tracks.indexOf(track);
    song.tracks.splice(at, 1);
    for (const { mix } of song.tracks) if (mix.duck_by === track.id) mix.duck_by = 0;
    app.changed();
    app.select(song.tracks[Math.min(at, song.tracks.length - 1)]);
  }

  function duplicatePattern() {
    const { track } = app;
    const copy = structuredClone(track.patterns[track.current]);
    if (copy.name) copy.name += " copy";
    addPattern(track, copy);
    rebuilt();
  }

  async function deletePattern() {
    const { track } = app;
    const bars = Object.values(track.arrangement).filter((id) => id === track.current).length;
    const question = `Remove pattern ${patternLabel(track, track.current)}? It is in ${bars} ${bars === 1 ? "bar" : "bars"} of the timeline.`;
    if (bars && !(await confirm("Remove pattern", question, "Remove"))) return;
    removePattern(track);
    rebuilt();
  }

  async function changeMeter(picked: string) {
    const [beats, unit] = picked.split("/").map(Number);
    const meter: Meter | null = picked === OTHER ? await askMeter(app.song) : { beats, unit };
    if (meter) {
      const lost = notesOutside(app.song, meter);
      const question = `Bars in ${meter.beats}/${meter.unit} are shorter and have no room for ${lost} ` +
        `${lost === 1 ? "note" : "notes"} at their end, in all tracks and patterns. Remove ${lost === 1 ? "it" : "them"}?`;
      if (!lost || (await confirm("Time signature", question, "Remove"))) setMeter(app.song, meter);
    }
    rebuilt(); // also when cancelled: the panel shows the old one again
  }

  /** All sliders that can move with the song. */
  function lanes() {
    const { blocks } = app.track;
    const owners = [{ id: 0, name: "Envelope", params: INSTRUMENT },
      { id: MIXER, name: "Mixer", params: [...MIX, ...DUCK] }, ...blocks.map((block) => {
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
      const meter = `${song.beats}/${song.unit}`;
      const meters = [...METERS, ...(METERS.includes(meter) ? [] : [meter]), OTHER];
      panel.dropdown("Time signature", meters, meters.indexOf(meter), (i) => void changeMeter(meters[i]),
        "How many beats a bar has, and what one beat is. 4/4 is the usual one, 3/4 is a waltz, 7/8 has seven eighth " +
        "notes. It is the same for the whole song. The tempo always counts quarter notes. Notes stay where they are in " +
        "their bar when you change it.");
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
        [track.mix.solo ? "Solo off" : "Solo", () => {
          track.mix.solo = !track.mix.solo;
          rebuilt();
        }],
        ["Duplicate", duplicate],
        ["Remove", remove]);
      panel.button("Add track", () => addTrack(newTrack(`Track ${song.tracks.length + 1}`)));

      const ids = patternIds(track);
      panel.group("Pattern",
        ["Duplicate", duplicatePattern],
        ids.length > 1 && ["Remove", deletePattern]);
      panel.chips("Pattern", ids.map((id) => patternLabel(track, id)), ids.indexOf(track.current), (i) => {
        track.current = ids[i];
        rebuilt();
      }, () => {
        addPattern(track, newPattern(edited.bars, edited.grid));
        rebuilt();
      });
      const chip = panel.el.querySelector<HTMLElement>(".chips [aria-checked=true]")!;
      panel.text("Name", edited.name, (name) => {
        edited.name = name;
        chip.textContent = chip.title = patternLabel(track, track.current);
        app.version++;
        timeline.refresh();
      }, touch
        ? "Draw: tap the grid to add a note, tap a note to delete it, drag a note sideways to move it or its right end " +
          "to change its length. Select: drag around notes, then move them together or use the buttons. Drag the note " +
          "names to scroll the pitch, the bar numbers to scroll a long pattern. The Vel strip below the grid makes notes louder (higher bar) or softer."
        : "Click in the grid to add a note, click a note to delete it. Drag a note to move it, with Ctrl to copy it, " +
          "or drag its right end to change its length. Shift and drag selects several; the arrow keys move them, with Shift " +
          "by an octave. Mouse wheel scrolls the pitch, with Shift or by dragging the bar numbers a long pattern. " +
          "Drag in the Vel strip below the grid to make notes louder (higher bar) or softer.");
      panel.choice("Bars", PATTERN_BARS.map(String), PATTERN_BARS.indexOf(edited.bars), (i) => {
        edited.bars = PATTERN_BARS[i];
        edited.notes = edited.notes.filter((n) => n[0] < stepsOf(edited, song));
        notesChanged();
      });
      const grids = gridsFor(song);
      panel.choice("Grid", grids.map((grid) => GRID_NAMES[GRIDS.indexOf(grid)]), grids.indexOf(edited.grid), (i) => {
        setGrid(edited, grids[i], song);
        notesChanged();
      }, "How finely a quarter note is split. 16ths: 4 equal parts. Triplets split it into 3 (or 6) equal parts " +
        "instead of 4: the rolling, swung feel. Fine: 12 parts, for lines played loosely by hand. " +
        "Changing it moves existing notes to the nearest new column.");
      panel.button("Clear pattern", () => {
        edited.notes = [];
        notesChanged();
      });

      panel.group("Recording");
      panel.choice("Count-in", ["Off", "1 bar", "2 bars"], recorder.countIn, (i) => (recorder.countIn = i));
      panel.choice("Metronome", [...CLICKS], CLICKS.indexOf(recorder.metronome), (i) => (recorder.metronome = CLICKS[i]),
        "Rec at the top" + (touch ? "" : " (or the key R)") + " writes what you play into the pattern above, on the " +
        "nearest column of its grid, while the patterns loop. Each time around adds to the last one. " +
        "Press Rec again to stop recording but keep playing.");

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
