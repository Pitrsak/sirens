/** The window: header with tabs, the five pages under it, and the loop that keeps them moving. */

import "./style.css";
import { Analyzer } from "./analyzer";
import { Audio } from "./audio";
import { message, openFile, saveFile } from "./dialogs";
import { TAIL } from "./export";
import { download } from "./files";
import { History } from "./history";
import { Keys } from "./keys";
import { Light } from "./light";
import { lightPage } from "./pages/light";
import { mixerPage } from "./pages/mixer";
import { songPage } from "./pages/song";
import { soundPage } from "./pages/sound";
import { visualPage } from "./pages/visual";
import { recorder } from "./recorder";
import { scene } from "./scenes";
import { BEATS_PER_BAR, TICKS_PER_BAR, barsToSeconds, clock, lastBar, readSong, songText } from "./song";
import { app } from "./state";
import { arrowButton, h, pill } from "./ui";

const FRAME = 1000 / 30; // the graphs and the light are tuned to 30 frames per second, the visuals run at 60
const SNAPSHOT_EVERY = 10; // frames between looks for a change to undo
const AUTOSAVE_EVERY = 60;
const AUTOSAVE = "sirens";

const analyzer = new Analyzer();
const history = new History();
const light = new Light();
const keys = new Keys(togglePlaying, toggleRecording);
keys.onnote = (note, velocity, time) => recorder.note(note, velocity, time);
let exporting: AbortController | null = null;
let fileName = "my song";

// --- the window ---

const sound = soundPage(keys);
const song = songPage(() => void exportWav());
const mixer = mixerPage();
const visual = visualPage();
const pages = { Sound: sound, Song: song, Mixer: mixer, Visual: visual, Light: lightPage(light) };
type Tab = keyof typeof pages;
let tab: Tab = "Sound";

const command = /Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd" : "Ctrl";
const undoButton = arrowButton(false, undo, `Undo (${command}+Z)`);
const redoButton = arrowButton(true, redo, `Redo (${command}+Shift+Z)`);
const playButton = pill("Play", togglePlaying, true);
const recordButton = pill("Rec", toggleRecording);
recordButton.classList.add("record");
recordButton.title = "Record what you play into the pattern (R)";
const tabs = (Object.keys(pages) as Tab[]).map((name) => pill(name, () => selectTab(name)));
document.body.append(
  h("header", { class: "top" },
    h("h1", {}, "Sirens"),
    undoButton,
    redoButton,
    h("nav", {}, ...tabs),
    pill("Open", () => void open()),
    pill("Save", () => void save()),
    recordButton,
    playButton),
  ...Object.values(pages).map((page) => page.el));

function selectTab(name: Tab) {
  tab = name;
  tabs.forEach((button) => {
    button.classList.toggle("primary", button.textContent === name);
    button.setAttribute("aria-pressed", String(button.textContent === name));
  });
  for (const [other, page] of Object.entries(pages)) page.el.hidden = other !== name;
}

let selected = 0;
app.refresh = () => {
  if (app.track.id !== selected) {
    selected = app.track.id;
    keys.releaseAll();
  }
  sound.refresh();
  song.refresh();
  mixer.refresh();
};

// --- playing ---

function togglePlaying() {
  if (exporting) exporting.abort();
  else if (app.playing) app.stop();
  else if (app.audio) app.play();
  else noSound();
  showPlaying();
}

/** Recording ends by itself when the player stops; stopping only the recording lets it play on. */
function toggleRecording() {
  if (exporting) return;
  if (recorder.on) {
    recorder.stop();
  } else if (app.audio) {
    snapshot(); // what was changed before is a step of its own
    recorder.start();
    app.refresh(); // it may have switched to Loop
  } else noSound();
  showPlaying();
}

const noSound = () => void message("No sound", audioError || "The sound is still loading.");

/** While it counts in, the record button shows the beat. */
function showRecording() {
  const toGo = Math.ceil((-app.tick / TICKS_PER_BAR) * BEATS_PER_BAR); // beats
  const text = recorder.on && toGo > 0 ? String(BEATS_PER_BAR - ((toGo - 1) % BEATS_PER_BAR)) : "Rec";
  if (recordButton.textContent !== text) recordButton.textContent = text;
  recordButton.setAttribute("aria-pressed", String(recorder.on));
}

function showPlaying() {
  playButton.textContent = app.playing || exporting ? "Stop" : "Play";
  showRecording();
  sound.playerChanged();
  song.playerChanged();
}

async function exportWav() {
  if (exporting || !app.audio) return;
  if (!app.song.tracks.some((t) => Object.keys(t.arrangement).some((bar) => Number(bar) < app.song.bars))) {
    return message("Export WAV", "The timeline is empty. Put some patterns on it first.");
  }
  exporting = new AbortController();
  showPlaying();
  const total = clock(barsToSeconds(app.song, lastBar(app.song)) + TAIL);
  const progress = (seconds: number) =>
    song.showExport(`Rendering ${clock(seconds)} / ${total}. Press Stop to cancel.`);
  progress(0);
  try {
    const name = `${fileName.split("/").pop()}.wav`;
    download(name, await app.audio.export(app.song, app.volume, exporting.signal, progress));
    song.showExport(`Exported to ${name} (${total}).`);
  } catch (error) {
    const cancelled = exporting.signal.aborted;
    song.showExport(cancelled ? "Export cancelled." : `Export failed: ${(error as Error).message}`);
  }
  exporting = null;
  showPlaying();
}

// --- files ---

/** Shows another song. */
function apply(data: unknown, trackIndex = 0) {
  app.setSong(readSong(data), trackIndex);
  visual.refresh();
  pages.Light.refresh();
  app.refresh();
}

async function open() {
  const file = await openFile("Open", "songs");
  if (!file) return;
  if (!Array.isArray((file.data as { tracks?: unknown } | null)?.tracks)) {
    return message("Open", "This file is not a song.");
  }
  app.stop();
  app.setStart(0);
  app.lane = null;
  apply(file.data);
  fileName = file.name;
  showPlaying();
}

async function save() {
  fileName = (await saveFile("Save", "songs", fileName, songText(app.song))) ?? fileName;
}

let saved = 0;
function autosave() {
  if (app.version === saved) return;
  saved = app.version;
  try {
    localStorage.setItem(AUTOSAVE, songText(app.song));
  } catch {
    // private windows may not allow it; Save still works
  }
}

// --- undo ---

let recorded = -1;
let pointers = 0; // a drag is one step: wait until everything is released
addEventListener("pointerdown", () => pointers++, true);
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => (pointers = Math.max(0, pointers - 1)), true);

function snapshot() {
  const passed = recorder.passed();
  if (pointers || app.version === recorded || (recorder.on && !passed)) return;
  recorded = app.version;
  history.record(app.song);
  showHistory();
}

function showHistory() {
  undoButton.disabled = !history.canUndo;
  redoButton.disabled = !history.canRedo;
}

function undo() {
  goTo(history.undo(app.song));
}

function redo() {
  goTo(history.redo(app.song));
}

/** Back to a state from the history. Playing goes on, the track and its automation stay selected. */
function goTo(text: string | null) {
  if (text !== null) {
    const index = app.song.tracks.indexOf(app.track);
    app.setSong(JSON.parse(text), index);
    recorded = app.version;
    visual.refresh();
    pages.Light.refresh();
    app.refresh();
  }
  showHistory();
}

addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).matches("input") || document.querySelector("dialog")) return;
  const key = e.key.toLowerCase();
  if (key === "z" && e.shiftKey || key === "y") redo();
  else if (key === "z") undo();
  else if (key === "s") void save();
  else if (key === "o") void open();
  else return;
  e.preventDefault();
});

// --- the loop ---

let frames = 0;
let last = 0;
let lastFrame = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  if (now - last < (tab === "Visual" ? FRAME / 2 : FRAME) - 4) return;
  const ms = Math.min(250, now - last);
  last = now;
  if (app.audio) analyzer.update(app.audio.analyser, ms / FRAME);
  if (tab === "Visual") visual.tick(analyzer, ms / 1000);
  if (now - lastFrame < FRAME - 4) return;
  lastFrame = now;
  showRecording();
  if (++frames % SNAPSHOT_EVERY === 0) snapshot();
  if (frames % AUTOSAVE_EVERY === 0) autosave();
  if (tab === "Sound") sound.tick(analyzer);
  if (tab === "Song") song.tick();
  if (tab === "Mixer") mixer.tick();
  light.update(analyzer.bands(), app.song.light);
  if (tab === "Light") pages.Light.tick();
}

addEventListener("pagehide", autosave);
document.addEventListener("visibilitychange", () => document.hidden && autosave());

// --- start ---

let audioError = "";
try {
  const text = localStorage.getItem(AUTOSAVE);
  apply(text ? JSON.parse(text) : { visual: scene("Liquid Glass") });
} catch {
  apply({});
}
snapshot();
showHistory();
selectTab("Sound");
requestAnimationFrame(frame);

Audio.start().then((audio) => {
  app.audio = audio;
  audio.onstatus = (status) => {
    const { playing, tick, time: _, ...meters } = status;
    app.tick = tick;
    recorder.update(status);
    app.meters = meters;
    if (playing !== app.playing) {
      app.playing = playing;
      showPlaying();
    }
    // a hidden page gets no frames, but the light should follow the music
    if (document.hidden && light.sending) {
      analyzer.update(audio.analyser);
      light.update(analyzer.bands(), app.song.light);
    }
  };
  for (const type of ["pointerup", "keydown", "click"]) addEventListener(type, () => audio.wake(), true);
  audio.send({ type: "volume", value: app.volume });
  audio.sync(app.song);
}).catch((error: Error) => {
  audioError = error.message;
  void message("No sound", audioError);
});
