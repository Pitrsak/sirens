/** Sound tab: the instrument of the selected track and playing it. */

import type { Analyzer } from "../analyzer";
import { BLOCKS, INSTRUMENT, kindOf } from "../catalog";
import { confirm, message, openFile, saveFile } from "../dialogs";
import { addSample, pickFile } from "../files";
import { Scope, Spectrum } from "../graphs";
import { connectMidi, midiAllowed, midiSupported, type Keys } from "../keys";
import { Piano } from "../piano";
import { recorder } from "../recorder";
import { describe, fileText, newBlock, noteName, patternLabel, readSound, type Block, type Sound } from "../song";
import { stackEditor } from "../stack";
import { app } from "../state";
import { Sidebar, h, textButton, touch, type Control } from "../ui";

/** The sound of the selected track, as data of its own. */
function soundOfTrack(): Sound {
  const { instrument, automation, blocks } = app.track;
  return structuredClone({ instrument, automation, blocks });
}

function applySound(sound: Sound) {
  // reading it gives the blocks new ids, so the copy is independent of the original
  Object.assign(app.track, readSound(JSON.parse(JSON.stringify(sound))));
  app.lane = null;
  app.changed();
  app.refresh();
}

export function soundPage(keys: Keys) {
  const scope = new Scope();
  const spectrum = new Spectrum();
  const status = h("div", { class: "status" });
  const piano = new Piano(keys);
  const octave = h("span");
  const octaves = h("div", { class: "octaves" },
    textButton("Octave down", () => keys.shiftOctave(-1)), octave, textButton("Octave up", () => keys.shiftOctave(1)));

  const midi = textButton("Connect MIDI", () => {
    connectMidi(keys).then(() => midi.remove(), () => message("MIDI", "The browser did not allow access to MIDI keyboards."));
  });
  let master: Control;
  const panel = new Sidebar((p) => {
    p.group("Output");
    master = p.slider({
      label: "Master", lo: 0, hi: 1, def: 0.5,
      help: "Overall loudness of all tracks. After it a limiter turns down moments that would be too loud.",
    }, app.volume, (value) => app.setVolume(value));
    p.choice("Keys", ["Play", "Hold"], 0, (i) => keys.setHold(i === 1),
      "Hold: a key keeps sounding until you press it again, so you can move the sliders and hear the change. " +
      "Envelope Sustain must be above 0.");
  });
  if (midiSupported) {
    void midiAllowed().then((allowed) => {
      if (allowed) connectMidi(keys).catch(() => {});
      else panel.el.querySelector(".group")!.append(midi);
    });
  }

  const el = h("main", {}, h("div", { class: "content" }, scope.el, spectrum.el, status,
    h("div", { class: "keyboard" }, touch && octaves, piano.el)), panel.el);

  async function paste() {
    const { name, sound } = app.clipboard!;
    const question = `Replace the sound of ${app.track.name} with the sound copied from ${name}?`;
    if (await confirm("Paste sound", question, "Paste")) applySound(sound);
  }

  async function loadPreset() {
    const file = await openFile("Load preset", "presets");
    if (!file) return;
    const data = file.data as Record<string, unknown> | null;
    if (!Array.isArray(data?.blocks)) return message("Load preset", "This file is not a sound preset.");
    applySound(readSound(data));
  }

  async function loadSound(block: Block) {
    const file = await pickFile("audio/*,.wav,.aif,.aiff,.flac");
    if (!file) return;
    try {
      block.extra = { file: await addSample(file) };
      app.changed();
      app.refresh();
    } catch (error) {
      await message("Load", `Cannot load this file: ${(error as Error).message}`);
    }
  }

  const showStatus = () => {
    const { track } = app;
    status.textContent = recorder.on
      ? `Recording into ${track.name}, pattern ${patternLabel(track, track.current)}`
      : `${track.name}: ${describe(track.blocks) || "empty"}`;
  };

  function refresh() {
    const { song, track } = app;
    showStatus();
    panel.rebuild(() => {
      panel.group("Track",
        ["Copy sound", () => {
          app.clipboard = { name: track.name, sound: soundOfTrack() };
          refresh();
        }],
        !!app.clipboard && ["Paste sound", paste]);
      panel.dropdown("Edit", song.tracks.map((t) => t.name), song.tracks.indexOf(track),
        (i) => app.select(song.tracks[i]), "Each track is its own instrument. Add tracks on the Song tab.");
      panel.text("Name", track.name, (name) => {
        if (!name) return;
        track.name = name;
        panel.el.querySelector("select")!.options[song.tracks.indexOf(track)].text = name;
        showStatus();
        app.version++;
      });
      if (app.clipboard) {
        panel.note(`Copied sound: ${app.clipboard.name}. Select another track and click Paste sound.`);
      }
      panel.group("Preset",
        ["Save", () => void saveFile("Save preset", "presets", track.name.replaceAll("/", "-"), fileText(soundOfTrack()))],
        ["Load", loadPreset]);
      panel.group("Envelope");
      panel.params(INSTRUMENT, track.instrument, () => app.changed());
      stackEditor(panel, {
        items: track.blocks,
        catalog: BLOCKS,
        kind: (block) => kindOf(BLOCKS, block.block),
        add: newBlock,
        addLabel: "Add block",
        emptyHint: "No sound yet. Add a source (Oscillator, Supersaw, FM, ...), then play with the keys " +
          (touch ? "below the graphs" : "A S D F G H J") + ". Effects go below the source.",
        changed: () => app.changed(),
        rebuilt: () => {
          app.changed();
          app.refresh();
        },
        load: (block) => block.block !== "Sampler" ? null : {
          onclick: () => void loadSound(block),
          note: block.extra.file?.split(/[\\/]/).pop() ?? "No sound file yet: click Load.",
        },
      });
    });
  }

  function tick(analyzer: Analyzer) {
    master.show(app.volume); // the Mixer tab has it too
    scope.show(analyzer);
    spectrum.show(analyzer);
    octave.textContent = noteName(keys.firstNote);
  }

  return { el, refresh, tick, playerChanged: showStatus };
}
