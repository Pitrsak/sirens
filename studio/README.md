# Sirens Studio

Sirens in the browser: the same app, look and song files as the Python version in `sirens/`,
with a sound engine written in Rust. The sound and the visuals are computed on the device you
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
| `src/` | The page, TypeScript without a framework. `pages/` has one file for each tab. |
| `src/painter.ts` | The visuals, on the graphics card (WebGL). |
| `server.ts` | Reads and writes `assets/` and sends the light over Art-Net. |
| `public/engine.wasm` | The built engine, so Rust is needed only to change it. |
| `tools/compare.py` | Checks that the engine sounds like the Python app. |

After a change in `engine/` run `npm run engine` (needs Rust with the `wasm32-unknown-unknown` target).

## Checks

    npm run check
    cargo test --release
    cargo build --release && python3 tools/compare.py

Render a song without a browser: `target/release/render ../assets/songs/sanctified.json out.wav`

## Different from the Python app on purpose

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
