"""přehrávač: hodiny, které zapínají a vypínají noty"""

from dataclasses import dataclass

from pyo import Pattern

from sirens.song import BEATS_PER_BAR, TICKS_PER_BAR, TICKS_PER_STEP


@dataclass
class SoundingNote:
    channel: int
    pitch: int
    ticks_left: int


class Player:
    """dva režimy: Loop opakuje otevřený pattern každé stopy, Song hraje skladbu podle časové osy"""
    def __init__(self, engine, song):
        self.engine = engine
        self.song = song
        self.mode = "Loop"
        self.playing = False
        self.start_bar = 0  # odkud hraje Song, takt od 0
        self.next_tick = 0  # zahraje se příště
        self.playing_tick = 0  # právě zní
        self.sounding_notes = []
        # Pattern z pyo pravidelně volá play_tick, jako v ukázce ze cvičení
        # s našimi patterny, ve kterých jsou noty, nemá tenhle Pattern nic společného
        # play_tick volá zvuková část pyo, takže běží souběžně s oknem
        self.clock = Pattern(self.play_tick, time=self.seconds_per_tick())

    def toggle(self):
        if self.playing:
            self.stop()
        else:
            self.play()

    def play(self):
        self.next_tick = self.first_tick()
        self.playing = True
        self.clock.play()

    def stop(self):
        if not self.playing:
            return
        self.playing = False
        self.clock.stop()
        # jinak by noty zůstaly viset
        for note in self.sounding_notes:
            self.engine.note_off(note.channel, note.pitch)
        self.sounding_notes = []

    def seconds_per_tick(self):
        # tik je nejmenší krok přehrávače
        # jedna šestnáctina má 3 tiky a celý takt 48
        seconds_per_beat = 60 / self.song.tempo
        return seconds_per_beat * BEATS_PER_BAR / TICKS_PER_BAR

    def play_tick(self):
        # přepočítává se pokaždé, aby se změna tempa za hraní hned projevila
        self.clock.time = self.seconds_per_tick()
        # nejdřív vypnout: stejná nota může na jednom tiku skončit i začít
        self.end_finished_notes()
        if self.next_tick >= self.end_tick():
            self.next_tick = self.first_tick()
        for track in self.song.tracks:
            if not track.muted:
                self.start_notes(track)
        self.playing_tick = self.next_tick
        self.next_tick += 1

    def first_tick(self):
        # když si uživatel na ose vybere takt až za posledním obsazeným, hraje se od začátku
        if self.mode == "Song" and self.start_bar < self.song.used_bars():
            return self.start_bar * TICKS_PER_BAR
        return 0

    def end_tick(self):
        if self.mode == "Song":
            return self.song.used_bars() * TICKS_PER_BAR
        return max(track.current_pattern().ticks() for track in self.song.tracks)

    def end_finished_notes(self):
        for note in self.sounding_notes:
            note.ticks_left -= 1
            if note.ticks_left <= 0:
                self.engine.note_off(note.channel, note.pitch)
        self.sounding_notes = [note for note in self.sounding_notes if note.ticks_left > 0]

    def start_notes(self, track):
        pattern, tick = self.pattern_and_tick(track)
        if pattern is None:
            return
        channel = track.instrument.channel
        # procházím kopii seznamu, protože v okně se zrovna může nota přidat nebo smazat
        for note in list(pattern.notes):
            if note.step * TICKS_PER_STEP == tick:
                self.engine.note_on(channel, note.pitch, note.velocity)
                self.sounding_notes.append(SoundingNote(channel, note.pitch, note.length * TICKS_PER_STEP))

    def pattern_and_tick(self, track):
        if self.mode == "Loop":
            pattern = track.current_pattern()
            # kratší pattern se ve smyčce opakuje
            return pattern, self.next_tick % pattern.ticks()
        bar, tick_in_bar = divmod(self.next_tick, TICKS_PER_BAR)
        pattern, bar_in_pattern = track.pattern_at_bar(bar)
        return pattern, bar_in_pattern * TICKS_PER_BAR + tick_in_bar
