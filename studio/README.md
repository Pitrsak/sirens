# Sirens Studio

Sirens in the browser: the same app, look and song files as the Python version in `sirens/`,
with a sound engine written in Rust and richer visuals. The sound and the visuals are computed on the device you
open it on, so the Raspberry Pi only hands out files and playing over the network adds no delay.

## Run

Needs Node.js 22 or newer.

    cd studio
    npm install        # only the first time
    npm run dev

Then open http://127.0.0.1:8484. Ctrl+C ends it; nothing keeps running.

**From a phone or another computer:** browsers allow this kind of sound only over https. Inside a
Tailscale network this provides it (only once, Tailscale remembers it):

    tailscale serve --bg --https=10000 http://127.0.0.1:8484

`npm run dev` then prints the address for the phone. Anyone in that network can open the page and
save songs, there is no password.

## Where things are saved

| What | Where |
|---|---|
| The song you are working on | In the browser, every 2 s. Each device has its own. |
| Save / Open | `assets/songs/` (or Download / From this device) |
| Presets | `assets/presets/`, a name like `drums/kick` makes a folder |
| Sounds for the Sampler | `assets/samples/` |

## What is inside

| Path | What it is |
|---|---|
| `engine/` | Sound engine and sequencer in Rust. Runs in the browser as WebAssembly, or natively. |
| `engine/src/mixer.rs` | Volume, pan, mute, solo and ducking of each track, and the limiter. |
| `src/recorder.ts` | Turns what is played by hand into notes. |
| `src/` | The page, TypeScript without a framework. `pages/` has one file for each tab. |
| `src/painter.ts` | The visuals: goes through the layers and says how they follow the music. |
| `src/shaders.ts`, `gpu.ts`, `fluid.ts` | What runs on the graphics card (WebGL). |
| `src/scenes.ts`, `palettes.ts` | Ready-made visuals, Surprise me, and the colours. |
| `server.ts` | Reads and writes `assets/` and sends the light over Art-Net. |
| `public/engine.wasm` | The built engine, so Rust is needed only to change it. |
| `tools/compare.py` | Checks that the engine sounds like the Python app. |

After a change in `engine/` run `npm run engine` (needs Rust with the `wasm32-unknown-unknown` target).

## Tracks and patterns

There is no limit. With everything playing at once, a Raspberry Pi 5 manages about 40 tracks in the browser
(measured with "the background world" copied several times); silent tracks cost almost nothing.

- Song tab: **+** adds a pattern (A to Z, then AA, AB, ...). They can have a name and up to 16 bars.
- Drag the bar numbers (or Shift + wheel) to scroll a long pattern. The wheel over the track names scrolls the tracks.

## Time signature

Song tab, under Tempo: 3/4 (a waltz), 4/4, 7/8, 12/8, ..., or **Other** for any with 1 to 32 beats of half, quarter,
eighth or 16th notes. It is the same for the whole song. The bars of the patterns and the timeline, the count-in and the
metronome follow it; the tempo always counts quarter notes.

- Every note stays where it is in its bar when it changes. Shorter bars have no room for their end; when there are
  notes, it asks before it removes them.
- Grids that do not split the beats evenly are not offered, e.g. 8th triplets in 7/8. A pattern that has one gets a
  finer one, with the notes at the same places.
- In the file 7/8 is `"beats": 7, "unit": 8`; without them the song is in 4/4. `grid` is the steps in a whole note.

## Writing notes

- **Draw:** click adds a note, click on a note deletes it. Drag a note to move it, its right end to change its length.
- **Select** (or Shift + drag): a frame around several notes. Then drag them, or use the buttons above the grid.
  **Duplicate** puts the copy right behind and makes the pattern longer when needed. **Paste** works in other
  patterns and tracks too. A moved or pasted note replaces what is in its way at the same pitch.
- Keys: Ctrl + A, C, X, V, D and Delete; arrows move by a step or a semitone, Shift + up / down by an octave,
  Shift + left / right changes the length. Ctrl + drag copies.

## Recording

**Rec** at the top (or the key R) counts in one bar and records what you play with the computer keyboard, the piano
on the page or MIDI into the pattern being edited. The patterns loop and each time around adds to the last one; Undo
takes back one time around. Pressed while patterns already loop, it records at once.

- Notes land on the nearest column of the pattern's grid. For loose timing choose the grid Fine.
- The delay of the speakers is subtracted, so play along with what you hear. Bluetooth headphones may not report theirs correctly.
- Count-in and metronome are set on the Song tab. The clicks are never in the exported WAV.

## Mixer

- **Volume, pan, solo and mute** for each track. Volume in the Sound tab belongs to the instrument and its presets,
  the one here to the song.
- **Ducking** turns a track down for a moment with every note of another one, e.g. the bass under the kick.
  Duck is how far, Recover how long it takes to come back. A muted track can do it too.
- **Limiter** on the master: turns loud moments down 1.5 ms before they come. It is always on and leaves quieter
  songs as they are. "limit -3.0" on the Master strip says how much it is doing.
- All of it except solo and mute can move with the song: Automation on the Song tab.

## Visuals

Pick one of the **Scenes** or press **Surprise me**, then change its layers. Undo brings the old ones back.

- Draw: Flow, Gradient, Ink, Tunnel, Landscape, Swarm, Orb, Black Hole, and the shapes of the Python app.
- Change what is above them: Glass, Kaleidoscope, Shockwave, Liquify, Film, and the effects of the Python app.

Every layer can follow the level, bass, mids, highs or beats. The picture has up to 1920 x 1080 and 60 frames
per second; on a slow graphics card it gets coarser by itself. The number above the picture shows the size.

Flow, Gradient, Glass, the liquid and the palettes come from the Event Horizon studio.

## Checks

    npm run check
    cargo test --release
    cargo build --release && python3 tools/compare.py

Render a song without a browser: `target/release/render ../assets/songs/sanctified.json out.wav`

## Different from the Python app on purpose

- The new visual layers. The Python app opens such a song too, but leaves these layers out.
- More than 8 tracks, patterns behind H or longer than 4 bars, and the mixer. The Python app ignores the mixer and
  the tracks above 8; a song that uses patterns behind H does not play there.
- Time signatures. The Python app plays every song in 4/4, so a waltz sounds wrong there.
- Dragging a note moves it. In the Python app a press on a note deletes it at once.
- Mute works at once and also silences notes played by hand. Before, sounding notes finished first.
- Loud songs go through the limiter instead of being cut off, so they can come out louder and cleaner.
- Beats are found also in loud songs, where the bass never stops.
- Works with fingers: swipe to scroll, tap and drag sideways to edit, hold to remove an automation point,
  drag the note names or bar numbers to scroll the editors. On narrow screens the panel is under the graphs.
- Export WAV takes seconds, it does not play the song in real time.
- Notes start on the exact sample, not on the next audio buffer.
- When all 8 voices are held, a new note replaces the oldest one instead of staying silent.
- A Filter below a Reverb, Delay or Chorus and another source uses each note's own envelope.
  The Python app mixes them up by one voice.
- Distortion and Bitcrush add no constant offset.
- Filter resonance starts at 1, because lower values could make the filter blow up.
- A Sampler sound is copied to `assets/samples/`, so the song works on every device.
