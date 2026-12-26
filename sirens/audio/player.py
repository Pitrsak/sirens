"""přehrávač: hodiny, které zapínají a vypínají noty"""

import threading
import time
from dataclasses import dataclass

from sirens.song import BEATS_PER_BAR, TICKS_PER_BAR, TICKS_PER_STEP


@dataclass
class SoundingNote:
    channel: int
    pitch: int
    ticks_left: int


class Player:
    """Loop opakuje otevřený pattern každé stopy, Song hraje časovou osu"""
    def __init__(self, engine, song):
        self.engine = engine
        self.song = song
        self.mode = "Loop"
        self.playing = False
        self.start_bar = 0  # odkud hraje Song, takt od 0
        self.next_tick = 0  # zahraje se příště
        self.playing_tick = 0  # právě zní
        self.sounding_notes = []
        self.thread = None

    def toggle(self):
        if self.playing:
            self.stop()
        else:
            self.play()

    def play(self):
        self.next_tick = self.first_tick()
        self.playing = True
        # vlastní vlákno, ať hodiny nebrzdí okno, daemon neblokuje zavření programu
        self.thread = threading.Thread(target=self.run_clock, daemon=True)
        self.thread.start()

    def stop(self):
        if not self.playing:
            return
        self.playing = False
        self.thread.join()
        # jinak by noty zůstaly viset
        for note in self.sounding_notes:
            self.engine.note_off(note.channel, note.pitch)
        self.sounding_notes = []

    def run_clock(self):
        # čas dalšího tiku se přičítá k minulému, takže se zpoždění nesčítají
        next_tick_time = time.perf_counter()
        while self.playing:
            self.play_tick()
            next_tick_time += self.seconds_per_tick()
            time.sleep(max(0, next_tick_time - time.perf_counter()))

    def seconds_per_tick(self):
        seconds_per_beat = 60 / self.song.tempo
        return seconds_per_beat * BEATS_PER_BAR / TICKS_PER_BAR

    def play_tick(self):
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
        # kopie, okno může noty měnit za běhu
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
