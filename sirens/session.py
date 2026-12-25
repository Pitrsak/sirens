"""ukládání a načítání jako JSON"""

import json
import os
from dataclasses import asdict
from pathlib import Path

from sirens.audio.rack import ALL_BLOCKS
from sirens.song import DEFAULT_BARS, DEFAULT_TEMPO, MAX_BARS, MIN_BARS, Note, Pattern
from sirens.visual.layers import ALL_LAYERS

PROJECT_FOLDER = Path(__file__).resolve().parents[1]
SONG_FOLDER = PROJECT_FOLDER / "assets" / "songs"
PRESET_FOLDER = PROJECT_FOLDER / "assets" / "presets"
AUTOSAVE = Path.home() / ".sirens" / "autosave.json"  # rozpracovaná píseň, mimo složku projektu
BLOCKS_BY_NAME = {block_class.NAME: block_class for block_class in ALL_BLOCKS}
LAYERS_BY_NAME = {layer_class.NAME: layer_class for layer_class in ALL_LAYERS}
BROKEN_FILE_ERRORS = (OSError, ValueError, KeyError, TypeError, AttributeError)


# --- z aplikace do slovníku ---

def capture(song, painter):
    return {
        "tempo": song.tempo,
        "bars": song.bars,
        "tracks": [capture_track(track) for track in song.tracks],
        "visual": [capture_layer(layer) for layer in painter.items],
    }


def capture_track(track):
    data = {
        "name": track.name,
        "muted": track.muted,
        "current": track.current,
        "view_low": track.view_low,
    }
    data.update(capture_sound(track))
    data["patterns"] = {name: capture_pattern(pattern) for name, pattern in track.patterns.items()
                        if not is_untouched(pattern)}
    # klíče v JSONu musí být text, při načtení se vrací na int
    data["arrangement"] = {str(bar): name for bar, name in track.arrangement.items()}
    return data


def capture_sound(track):
    return {
        # kopie, ne odkaz na živé nastavení
        "instrument": dict(track.instrument.settings),
        "blocks": [capture_block(block) for block in track.instrument.rack.items],
    }


def capture_block(block):
    return {
        "block": block.NAME,
        "values": dict(block.settings),
        "extra": block.extra(),
        "enabled": block.enabled,
    }


def capture_layer(layer):
    return {
        "layer": layer.NAME,
        "values": dict(layer.settings),
        "enabled": layer.enabled,
    }


def capture_pattern(pattern):
    notes = sorted(pattern.notes, key=lambda note: (note.step, note.pitch))
    return {
        "bars": pattern.bars,
        "notes": [asdict(note) for note in notes],
    }


def is_untouched(pattern):
    return not pattern.notes and pattern.bars == 1


# --- ze slovníku zpátky do aplikace ---

def restore(data, song, painter):
    """prázdný slovník dá novou prázdnou píseň"""
    if data and "tracks" not in data:
        raise ValueError("not a song")
    for track in list(song.tracks):
        song.remove_track(track)
    song.tempo = data.get("tempo", DEFAULT_TEMPO)
    song.bars = min(MAX_BARS, max(MIN_BARS, data.get("bars", DEFAULT_BARS)))
    for track_data in data.get("tracks", []):
        restore_track(song.add_track(), track_data)
    if not song.tracks:
        song.add_track()

    painter.clear()
    for layer_data in data.get("visual", []):
        restore_layer(painter, layer_data)


def restore_track(track, data):
    track.name = data["name"]
    track.muted = data.get("muted", False)
    track.current = data.get("current", "A")
    track.view_low = data.get("view_low", track.view_low)
    restore_sound(track, data)
    for name, pattern_data in data["patterns"].items():
        track.patterns[name] = restore_pattern(pattern_data)
    track.arrangement = {int(bar): name for bar, name in data["arrangement"].items()}


def restore_sound(track, data):
    track.instrument.load_settings(data["instrument"])
    rack = track.instrument.rack
    rack.clear()
    for block_data in data["blocks"]:
        if block_data["block"] in BLOCKS_BY_NAME:
            block = rack.add(BLOCKS_BY_NAME[block_data["block"]])
            block.load_settings(block_data["values"])
            block.load_extra(block_data.get("extra", {}))
            block.enabled = block_data.get("enabled", True)
    # enabled se nastavilo až po přidání, tak zapojit znovu
    rack.rebuild()


def restore_pattern(data):
    pattern = Pattern(data["bars"])
    pattern.notes = [restore_note(note_data) for note_data in data["notes"]]
    return pattern


def restore_note(data):
    # starší soubory mají notu jako seznam [step, pitch, length, velocity]
    if isinstance(data, list):
        return Note(*data)
    return Note(**data)


def restore_layer(painter, data):
    if data["layer"] in LAYERS_BY_NAME:
        layer = painter.add(LAYERS_BY_NAME[data["layer"]])
        layer.load_settings(data["values"])
        layer.enabled = data.get("enabled", True)


def duplicate_track(song, track):
    """kopie stopy se stejným zvukem a patterny, ale s prázdným aranžmá

    když už není volný kanál, vrátí None
    """
    copy = song.add_track()
    if copy is not None:
        data = capture_track(track)
        data["name"] = f"{track.name} copy"
        data["arrangement"] = {}
        restore_track(copy, data)
    return copy


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    # zapíšu vedle a přejmenuju, při pádu tak nezůstane půlka souboru
    unfinished = path.with_suffix(".tmp")
    unfinished.write_text(json.dumps(rounded(data), indent=2), encoding="utf-8")
    os.replace(unfinished, path)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def rounded(data):
    """desetinná čísla na 4 místa, JSON se pak dá číst"""
    if isinstance(data, float):
        return round(data, 4)
    if isinstance(data, dict):
        return {key: rounded(value) for key, value in data.items()}
    if isinstance(data, list):
        return [rounded(item) for item in data]
    return data
