"""Checks that the Rust engine sounds like the Python app.

Plays one note through every kind of block in both engines and subtracts the results.
What remains ("null") is the difference: -60 dB is a thousandth of the sound.

    cargo build --release          (in studio/)
    python3 studio/tools/compare.py

Needs pyo 1.0.6 with pyo64 (Debian: python3-pyo), numpy and OpenCV.
"""

import json
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
RENDER = ROOT / "studio/target/release/render"
RATE, BUFFER = 44100, 64
TEMPO = 215.33203125                       # one player tick = exactly 1024 samples
WARMUP = RATE // 4 // BUFFER * BUFFER      # silence before the note
LENGTH = RATE // BUFFER * BUFFER


def block(name, **values):
    return {"block": name, "values": {k.replace("_", " "): v for k, v in values.items()}}


SAW = block("Oscillator", Wave=1, Brightness=0.7)
# The Python app reads its distortion table slightly off centre, which adds a small constant
# offset. The Rust engine does not, so Distortion and Bitcrush can only match to about -30 dB.
OFFSET = -25
CASES = {
    "Sine": ([block("Oscillator", Wave=0, Brightness=0.7)], -60),
    "Saw": ([SAW], -60),
    "Square": ([block("Oscillator", Wave=2, Brightness=0.7)], -60),
    "Triangle": ([block("Oscillator", Wave=3, Brightness=0.7)], -60),
    "Octave, Detune": ([block("Oscillator", Octave=1, Detune=30)], -60),
    "Pitch drop": ([block("Oscillator", Wave=0, Pitch_drop=24, Drop_time=0.06)], -60),
    "Supersaw": ([block("Supersaw")], -25),
    "FM": ([block("FM")], -60),
    "Additive": ([block("Additive")], -60),
    "Low-pass": ([SAW, block("Filter", Mode=0, Resonance=5)], -60),
    "Band-pass": ([SAW, block("Filter", Mode=1)], -60),
    "High-pass": ([SAW, block("Filter", Mode=2)], -60),
    "Filter envelope": ([SAW, block("Filter", Envelope=0.5)], -60),
    "Filter wobble": ([SAW, block("Filter", Wobble=0.5)], -60),
    "Distortion": ([SAW, block("Distortion", Drive=10, Mix=0.7)], OFFSET),
    "Bitcrush": ([SAW, block("Bitcrush", Bits=5, Mix=0.7)], OFFSET),
    "Chorus": ([SAW, block("Chorus")], -60),
    "Delay": ([SAW, block("Delay", Time=0.09, Feedback=0.5, Mix=0.5)], -60),
    "Reverb": ([SAW, block("Reverb", Mix=0.5)], -60),
}


def song(blocks):
    return {"tempo": TEMPO, "bars": 8, "tracks": [{
        "instrument": {"Attack": 0.01, "Decay": 0.05, "Sustain": 0.5, "Release": 0.1, "Volume": 1},
        "blocks": blocks,
        "patterns": {"A": {"bars": 1, "grid": 16, "notes": [[0, 57, 4, 127]]}},
        "arrangement": {"0": "A"},
    }]}


def reference(song_file, out):
    """Renders a song with the Python app's own classes, buffer by buffer. Runs in its own process."""
    import pyo64
    sys.modules["pyo"] = pyo64             # the app imports pyo; use the 64-bit build
    sys.path.insert(0, str(ROOT))
    import sirens.audio.engine as engine_module
    from sirens import session
    from sirens.audio.player import Player
    from sirens.light.rig import LightRig
    from sirens.song import Song
    from sirens.visual.painter import Painter

    class OfflineServer(pyo64.Server):
        def __init__(self, sr, nchnls, **_):
            super().__init__(sr=sr, nchnls=nchnls, buffersize=BUFFER, duplex=0, audio="manual")

        def setMidiInputDevice(self, device):
            pass

    engine_module.Server = OfflineServer
    engine = engine_module.AudioEngine(sample_rate=RATE)
    song = Song()
    session.restore(json.loads(Path(song_file).read_text()), song, Painter(), LightRig())
    engine.play(song.outputs())

    # Sliders start at their values instead of gliding there.
    for track in song.tracks:
        for owner in [track.instrument, *track.instrument.rack.blocks]:
            for signal in [*vars(owner).values(), *getattr(owner, "values", {}).values()]:
                if isinstance(signal, pyo64.SigTo):
                    signal.time = 0

    # In manual mode the server never empties its MIDI queue, so notes skip it.
    notes = {t.instrument.channel: t.instrument.notes for t in song.tracks}
    engine.send_note = lambda channel, pitch, velocity: (
        notes[channel]._base_handler.addMidiEvent(pitch, velocity))

    table = pyo64.NewTable((WARMUP + LENGTH + 1024) / RATE)
    recorder = pyo64.TableRec(engine.safe, table).play()  # noqa: F841 (must stay alive)
    player = Player(engine, song)
    player.mode = "Song"
    for start in range(0, WARMUP + LENGTH + 512, BUFFER):
        at = start - WARMUP
        if at >= 0 and at % 1024 == 0:
            player._on_tick()
        engine.server.process()
    np.save(out, np.asarray(table.getTable(), dtype=np.float32))


def compare(case):
    name, (blocks, limit) = case
    with tempfile.TemporaryDirectory() as folder:
        folder = Path(folder)
        (folder / "song.json").write_text(json.dumps(song(blocks)))
        subprocess.run([sys.executable, __file__, "--reference", folder / "song.json", folder / "old.npy"],
                       check=True, stdout=subprocess.DEVNULL)
        subprocess.run([RENDER, folder / "song.json", folder / "new.wav", "--tempo", str(TEMPO),
                        "--seconds", str(LENGTH / RATE), "--warmup", str((WARMUP + 0.5) / RATE)],
                       check=True, stdout=subprocess.DEVNULL)
        old = np.load(folder / "old.npy").astype(float)
        new = np.frombuffer((folder / "new.wav").read_bytes()[44:], "<f4")[::2] * 2 ** 0.5
    # pyo answers a note two buffers later
    old = old[2 * BUFFER:][:len(new)]
    new = new[:len(old)]
    null = 10 * np.log10(np.mean((old - new) ** 2) / np.mean(old ** 2) + 1e-20)
    return name, null, limit


def main():
    failed = 0
    with ThreadPoolExecutor(3) as pool:
        for name, null, limit in pool.map(compare, CASES.items()):
            failed += null > limit
            print(f"{name:16} {null:7.1f} dB  {'ok' if null <= limit else f'FAILED (limit {limit} dB)'}")
    sys.exit(bool(failed))


if __name__ == "__main__":
    if sys.argv[1:2] == ["--reference"]:
        reference(*sys.argv[2:])
    else:
        main()
