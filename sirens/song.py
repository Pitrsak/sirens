"""píseň: stopy, jejich patterny s notami a rozložení patternů na časové ose"""
from dataclasses import dataclass

from sirens.audio.instrument import Instrument

BEATS_PER_BAR = 4
STEPS_PER_BAR = 16  # šestnáctiny
TICKS_PER_STEP = 3  # tiky přehrávače na krok
TICKS_PER_BAR = STEPS_PER_BAR * TICKS_PER_STEP
PATTERN_NAMES = "ABCDEFGH"
MAX_TRACKS = 8
DEFAULT_TEMPO = 110  # BPM, doby za minutu
DEFAULT_BARS = 32
MIN_BARS = 4
MAX_BARS = 512


@dataclass
class Note:
    step: int  # začátek v krocích od začátku patternu
    pitch: int  # MIDI číslo noty, 60 = C4
    length: int  # délka v krocích
    velocity: int = 100  # síla úhozu 1..127


class Pattern:
    def __init__(self, bars=1):
        self.bars = bars
        self.notes = []

    def steps(self):
        return self.bars * STEPS_PER_BAR

    def ticks(self):
        return self.bars * TICKS_PER_BAR

    def note_at(self, step, pitch):
        for note in self.notes:
            if note.pitch == pitch and note.step <= step < note.step + note.length:
                return note
        return None

    def set_bars(self, bars):
        """při zkrácení zahodí noty, které začínají za novým koncem"""
        self.bars = bars
        self.notes = [note for note in self.notes if note.step < self.steps()]


class Track:
    def __init__(self, name, channel):
        self.name = name
        self.muted = False
        self.instrument = Instrument(channel)
        self.patterns = {letter: Pattern() for letter in PATTERN_NAMES}
        self.current = "A"
        self.arrangement = {}  # číslo taktu (od 0) -> jméno patternu
        self.view_low = 48  # nejnižší nota vidět v editoru, C3

    def current_pattern(self):
        return self.patterns[self.current]

    def pattern_at_bar(self, bar):
        """vrátí (pattern, takt uvnitř patternu), v prázdném taktu (None, 0)

        stejný pattern v sousedních taktech tvoří jeden úsek a hraje od jeho začátku
        """
        name = self.arrangement.get(bar)
        if name is None:
            return None, 0
        first_bar = bar
        while self.arrangement.get(first_bar - 1) == name:
            first_bar -= 1
        pattern = self.patterns[name]
        # % zopakuje kratší pattern přes delší úsek
        return pattern, (bar - first_bar) % pattern.bars


class Song:
    def __init__(self):
        self.tempo = DEFAULT_TEMPO
        self.bars = DEFAULT_BARS
        self.tracks = []

    def add_track(self):
        # každá stopa má svůj MIDI kanál, beru první volný
        used_channels = [track.instrument.channel for track in self.tracks]
        for channel in range(1, MAX_TRACKS + 1):
            if channel not in used_channels:
                track = Track(f"Track {len(self.tracks) + 1}", channel)
                self.tracks.append(track)
                return track
        return None

    def remove_track(self, track):
        # prázdný rack = nástroj přestane hrát
        track.instrument.rack.clear()
        # nástroj a rack na sebe odkazují navzájem, bez rozpojení by je Python neuvolnil hned
        # a pyo by je do té doby počítalo dál
        track.instrument.rack = None
        self.tracks.remove(track)

    def used_bars(self):
        """kolik taktů přehrát, aby zazněl i poslední obsazený, aspoň 1"""
        last_bar = 0
        for track in self.tracks:
            # kopie klíčů (list), okno může arrangement měnit, když ho čte vlákno přehrávače
            for bar in list(track.arrangement):
                if bar < self.bars:
                    last_bar = max(last_bar, bar)
        return last_bar + 1

    def seconds(self):
        return self.bars * BEATS_PER_BAR * 60 / self.tempo

    def outputs(self):
        return [track.instrument.output for track in self.tracks]

    def forget_old_sounds(self):
        for track in self.tracks:
            track.instrument.forget_old_sounds()
