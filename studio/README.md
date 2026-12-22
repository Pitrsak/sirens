# Sirens Studio

The browser version of Sirens. Sound is computed on the device you play on, so the
Raspberry Pi only serves the page and the songs, and playing over the network adds no delay.

| Folder | What it is |
|---|---|
| `engine/` | Sound engine and sequencer in Rust. Runs in the browser as WebAssembly, or natively. |
| `web/` | The page (TypeScript, no framework). The engine runs on the browser's audio thread. |
| `server/` | Small Rust server for the page and `assets/songs/`. |
| `tools/compare.py` | Checks that the engine sounds like the Python app. |

It reads the same song files as the Python app in `sirens/`, which stays here as the
reference until the studio can do everything it does.

## Build and run

Needs Rust (with the `wasm32-unknown-unknown` target) and Node.js.

    studio/build.sh
    studio/target/release/sirens-server

Then open http://127.0.0.1:8484. The server takes `--listen`, `--web` and `--songs`.

**From another device:** browsers allow low-latency audio only over HTTPS, so put the
server behind a proxy that provides it, for example inside your Tailscale network:

    tailscale serve --bg --https=10000 http://127.0.0.1:8484

**While working on the page:** `npm run dev` in `web/`, with the server running for the songs.

## Render a song without a browser

    studio/target/release/render assets/songs/sanctified.json out.wav

## Tests

    cargo test --release           (in studio/)
    python3 studio/tools/compare.py

## Where it differs from the Python app on purpose

- Notes start on the exact sample, not on the next audio buffer.
- When all 8 voices are held, a new note replaces the oldest one instead of staying silent.
- A Filter below a Reverb, Delay or Chorus and another source uses each note's own envelope.
  The Python app mixes them up by one voice.
- Distortion and Bitcrush add no constant offset.
- Filter resonance starts at 1, because lower values could make the filter blow up.
- Silent notes and effects cost no processor time.
