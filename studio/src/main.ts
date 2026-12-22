/** The window: header with tabs, the four pages under it, and the loop that keeps them moving. */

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
import { songPage } from "./pages/song";
import { soundPage } from "./pages/sound";
import { visualPage } from "./pages/visual";
import { barsToSeconds, clock, fileText, lastBar, readSong } from "./song";
import { app } from "./state";
import { arrowButton, h, pill } from "./ui";

const FRAME = 1000 / 30; // the pictures are tuned to 30 frames per second
const SNAPSHOT_EVERY = 10; // frames between looks for a change to undo
const AUTOSAVE_EVERY = 60;
const AUTOSAVE = "sirens";

const analyzer = new Analyzer();
const history = new History();
const light = new Light();
const keys = new Keys(togglePlaying);
let exporting: AbortController | null = null;
let fileName = "my song";

// --- the window ---

const sound = soundPage(keys);
const song = songPage(() => void exportWav());
const visual = visualPage();
const pages = { Sound: sound, Song: song, Visual: visual, Light: lightPage(light) };
type Tab = keyof typeof pages;
let tab: Tab = "Sound";

const command = /Mac|iPhone|iPad/.test(navigator.platform) ? "Cmd" : "Ctrl";
const undoButton = arrowButton(false, undo, `Undo (${command}+Z)`);
const redoButton = arrowButton(true, redo, `Redo (${command}+Shift+Z)`);
const playButton = pill("Play", togglePlaying, true);
const tabs = (Object.keys(pages) as Tab[]).map((name) => pill(name, () => selectTab(name)));
document.body.append(
  h("header", { class: "top" },
    h("h1", {}, "Sirens"),
    undoButton,
    redoButton,
    h("nav", {}, ...tabs),
    pill("Open", () => void open()),
    pill("Save", () => void save()),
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
};

// --- playing ---

function togglePlaying() {
  if (exporting) exporting.abort();
  else if (app.playing) app.stop();
  else if (app.audio) app.play();
  else void message("No sound", audioError || "The sound is still loading.");
  showPlaying();
}

function showPlaying() {
  playButton.textContent = app.playing || exporting ? "Stop" : "Play";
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
  fileName = (await saveFile("Save", "songs", fileName, fileText(app.song))) ?? fileName;
}

let saved = 0;
function autosave() {
  if (app.version === saved) return;
  saved = app.version;
  try {
    localStorage.setItem(AUTOSAVE, JSON.stringify(app.song));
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
  if (pointers || app.version === recorded) return;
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
function frame(now: number) {
  requestAnimationFrame(frame);
  if (now - last < FRAME - 4) return;
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (++frames % SNAPSHOT_EVERY === 0) snapshot();
  if (frames % AUTOSAVE_EVERY === 0) autosave();
  if (app.audio) analyzer.update(app.audio.analyser);
  if (tab === "Sound") sound.tick(analyzer);
  if (tab === "Song") song.tick();
  if (tab === "Visual") visual.tick(analyzer, dt);
  light.update(analyzer.bands(), app.song.light);
  if (tab === "Light") pages.Light.tick();
}

addEventListener("pagehide", autosave);
document.addEventListener("visibilitychange", () => document.hidden && autosave());

// --- start ---

let audioError = "";
try {
  apply(JSON.parse(localStorage.getItem(AUTOSAVE) ?? "{}"));
} catch {
  apply({});
}
snapshot();
showHistory();
selectTab("Sound");
requestAnimationFrame(frame);

Audio.start().then((audio) => {
  app.audio = audio;
  audio.onstatus = ({ playing, tick }) => {
    app.tick = tick;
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
