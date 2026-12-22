import { Audio } from "./audio";
import { TICKS_PER_BAR } from "./engine";
import type { Status } from "./messages";
import { Piano, typing } from "./piano";
import { drawScope } from "./scope";
import "./style.css";

/** The parts of a song file this page shows. The engine reads the rest. */
interface Song {
  tempo: number;
  bars: number;
  tracks: { name: string; muted: boolean; arrangement: Record<string, string> }[];
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const songs = $<HTMLSelectElement>("songs");
const play = $<HTMLButtonElement>("play");
const tracks = $("tracks");
const playhead = $("playhead");
const volume = $<HTMLInputElement>("volume");
const exportButton = $<HTMLButtonElement>("export");
const file = $<HTMLInputElement>("file");

let audio: Audio;
let song: Song | null = null;
let json = new Uint8Array();
let title = "";
let bars = 1; // up to the last bar with anything in it
let playing = false;
let startBar = 0;
let selected = 0;
let rows: { row: HTMLElement; meter: HTMLElement; level: number }[] = [];

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const barSeconds = () => (60 / (song?.tempo ?? 120)) * 4;

function say(text: string, error = false) {
  const message = $("message");
  message.textContent = text;
  message.classList.toggle("error", error);
}

async function openSong(name: string) {
  const response = await fetch(`songs/${encodeURIComponent(name)}.json`);
  if (!response.ok) throw new Error(`The song "${name}" did not load.`);
  show(name, new Uint8Array(await response.arrayBuffer()));
}

/** Shows and loads a song. False when the file is not a song; the current one then stays. */
function show(name: string, bytes: Uint8Array<ArrayBuffer>): boolean {
  let parsed: Song;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(parsed.tracks)) throw new Error();
  } catch {
    say(`"${name}" is not a song file.`, true);
    return false;
  }
  song = parsed;
  json = bytes;
  title = name;
  startBar = 0;
  audio.send({ type: "load", json });
  const used = song.tracks.flatMap((t) => Object.keys(t.arrangement ?? {}).map(Number)).filter((b) => b < song!.bars);
  bars = Math.max(1, ...used.map((b) => b + 1));
  $("info").textContent = `${clock(bars * barSeconds())}, ${Math.round(song.tempo)} BPM`;
  say("");
  drawTracks(song);
  select(0);
  moveTo(0);
  return true;
}

function drawTracks(song: Song) {
  tracks.replaceChildren(playhead);
  rows = song.tracks.map((track, index) => {
    const row = document.createElement("div");
    row.className = "track";

    const mute = document.createElement("button");
    mute.className = "mute";
    mute.textContent = "M";
    mute.title = `Mute ${track.name}`;
    const setMuted = () => {
      mute.setAttribute("aria-pressed", String(track.muted));
      row.classList.toggle("muted", track.muted);
    };
    setMuted();
    mute.onclick = () => {
      track.muted = !track.muted;
      setMuted();
      audio.send({ type: "mute", track: index, muted: track.muted });
    };

    const name = document.createElement("button");
    name.className = "name";
    name.textContent = track.name;
    name.title = "Play this instrument on the keyboard";
    name.onclick = () => select(index);
    const meter = document.createElement("span");
    meter.className = "meter";
    name.append(meter);

    const lane = document.createElement("div");
    lane.className = "lane";
    for (let bar = 0; bar < bars; ) {
      const pattern = track.arrangement?.[bar];
      let end = bar + 1;
      while (end < bars && track.arrangement?.[end] === pattern) end++;
      if (pattern) {
        const clip = document.createElement("div");
        clip.className = "clip";
        clip.textContent = pattern;
        clip.style.left = `${(bar / bars) * 100}%`;
        clip.style.width = `${((end - bar) / bars) * 100}%`;
        clip.style.setProperty("--shade", String(pattern.charCodeAt(0) - 65));
        lane.append(clip);
      }
      bar = end;
    }
    lane.onclick = (event) => {
      const box = lane.getBoundingClientRect();
      seek(Math.floor(((event.clientX - box.left) / box.width) * bars));
    };

    row.append(mute, name, lane);
    tracks.append(row);
    return { row, meter, level: 0 };
  });
}

function select(index: number) {
  piano.releaseAll();
  selected = index;
  rows.forEach(({ row }, i) => row.classList.toggle("selected", i === index));
  hint();
}

function hint(low = 48) {
  const name = song?.tracks[selected]?.name ?? "";
  $("hint").textContent = `Playing ${name}. Keys A to K, X and C change octave (now C${low / 12 - 1}).`;
}

function moveTo(tick: number) {
  const bar = tick / TICKS_PER_BAR;
  playhead.style.setProperty("--at", String(bar / bars));
  $("time").textContent = clock(bar * barSeconds());
}

function seek(bar: number) {
  startBar = Math.min(Math.max(0, bar), bars - 1);
  moveTo(startBar * TICKS_PER_BAR);
  if (playing) audio.send({ type: "play", bar: startBar });
}

function toggle() {
  if (!song) return;
  audio.wake();
  audio.send(playing ? { type: "stop" } : { type: "play", bar: startBar });
}

function onStatus(status: Status) {
  if (status.playing !== playing) {
    playing = status.playing;
    play.textContent = playing ? "Stop" : "Play";
    if (!playing) moveTo(startBar * TICKS_PER_BAR);
  }
  if (playing) moveTo(status.tick);
  rows.forEach((row, i) => {
    row.level = Math.max(Math.min(1, status.peaks[i]), row.level * 0.85);
    const db = 20 * Math.log10(Math.max(row.level, 1e-4));
    row.meter.style.transform = `scaleX(${Math.max(0, (db + 50) / 50)})`;
  });
}

async function exportWav() {
  if (!song) return;
  exportButton.disabled = true;
  say("Exporting...");
  const result = await audio.exportWav({
    json,
    muted: song.tracks.map((t) => t.muted),
    volume: Number(volume.value),
  });
  exportButton.disabled = false;
  if ("error" in result) return say(result.error, true);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(result.wav);
  link.download = `${title}.wav`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  say(`Exported ${clock(result.seconds)} of audio in ${result.took.toFixed(1)} s.`);
}

const piano = new Piano(
  $("piano"),
  (pitch, velocity) => {
    if (!audio) return;
    audio.wake();
    audio.send({ type: "note", track: selected, pitch, velocity });
  },
  hint,
);

async function start() {
  audio = await Audio.start();
  audio.onstatus = onStatus;
  drawScope($<HTMLCanvasElement>("scope"), audio.analyser);

  play.onclick = toggle;
  exportButton.onclick = exportWav;
  volume.oninput = () => audio.send({ type: "volume", value: Number(volume.value) });
  songs.onchange = () => {
    openSong(songs.value).catch(report);
    songs.blur(); // so letter keys play notes again
  };
  $("open").onclick = () => file.click();
  file.onchange = async () => {
    const picked = file.files?.[0];
    file.value = "";
    if (!picked) return;
    const name = picked.name.replace(/\.json$/i, "");
    if (show(name, new Uint8Array(await picked.arrayBuffer()))) songs.selectedIndex = -1;
  };
  addEventListener("keydown", (event) => {
    if (event.code !== "Space" || event.repeat || typing(event)) return;
    event.preventDefault(); // would also click the focused button
    toggle();
  });
  addEventListener("keyup", (event) => {
    if (event.code === "Space" && !typing(event)) event.preventDefault();
  });

  const response = await fetch("api/songs");
  if (!response.ok) throw new Error("The list of songs did not load.");
  const names: string[] = await response.json();
  songs.replaceChildren(...names.map((name) => new Option(name, name)));
  if (names.length) await openSong(names[0]);
}

const report = (error: unknown) => say(error instanceof Error ? error.message : String(error), true);
start().catch(report);
