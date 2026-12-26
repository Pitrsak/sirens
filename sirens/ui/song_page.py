"""záložka Song: noty patternu a časová osa"""

import wx

from sirens import session
from sirens.param import Param
from sirens.song import MAX_BARS, MAX_TRACKS, MIN_BARS, PATTERN_NAMES, Pattern
from sirens.ui.page import Page
from sirens.ui.pattern_view import PatternView
from sirens.ui.timeline_view import TimelineView
from sirens.ui.widgets import confirm

MODES = ("Loop", "Song")
PATTERN_BARS = (1, 2, 4)
PREVIEW_MS = 200

TEMPO = Param("Tempo", low=40, high=200, default=110, unit="bpm", step=1)
SONG_LENGTH = Param("Song length", low=MIN_BARS, high=MAX_BARS, default=32, unit="bars", step=4,
                    help="When the bars do not fit, scroll the timeline with the mouse wheel.")


class SongPage(Page):
    def __init__(self, parent, engine, song, player, on_select_track, on_tracks_changed):
        super().__init__(parent)
        self.engine = engine
        self.song = song
        self.player = player
        self.track = song.tracks[0]
        self.on_tracks_changed = on_tracks_changed

        self.pattern_view = PatternView(self, player, self.track, play_preview=self.preview_note)
        self.timeline = TimelineView(self, song, player, self.track, on_select_track, self.toggle_mute)
        self.add_to_main(self.pattern_view, stretch=True)
        self.add_to_main(self.timeline)
        self.refresh()

    def select_track(self, track):
        self.track = track
        self.pattern_view.track = track
        self.timeline.selected_track = track
        self.refresh()

    def refresh(self):
        self.sidebar.clear()
        self.add_playback_controls()
        self.add_track_controls()
        self.sidebar.finish()
        self.timeline.fit_height()
        self.Layout()
        self.redraw_views()

    def update(self):
        if self.player.playing:
            self.redraw_views()

    def redraw_views(self):
        self.pattern_view.redraw()
        self.timeline.redraw()

    def add_playback_controls(self):
        self.sidebar.add_heading("Playback")
        self.sidebar.add_choice(
            "Mode", MODES, MODES.index(self.player.mode), self.set_mode,
            help="Loop repeats the pattern each track is editing. Song plays the timeline, "
                 "click a bar number to choose where it starts.")
        self.sidebar.add_control(TEMPO, self.song.tempo, self.set_tempo)
        self.sidebar.add_control(SONG_LENGTH, self.song.bars, self.set_song_length)
        self.duration_note = self.sidebar.add_note("")
        self.show_duration()

    def add_track_controls(self):
        pattern = self.track.current_pattern()
        self.sidebar.add_heading(self.track.name, [
            ("Unmute" if self.track.muted else "Mute", lambda: self.toggle_mute(self.track)),
            ("Duplicate", self.duplicate_track),
            ("Remove", self.remove_track),
        ])
        self.sidebar.add_choice(
            "Pattern", PATTERN_NAMES, PATTERN_NAMES.index(self.track.current), self.set_pattern,
            help="Click the grid to add a note, drag to make it longer, click a note to delete it. "
                 "The strip below the grid sets how loud the notes are.")
        self.sidebar.add_choice(
            "Length", ("1 bar", "2 bars", "4 bars"), PATTERN_BARS.index(pattern.bars), self.set_pattern_bars,
            help="How long the pattern is.")
        self.sidebar.add_button("Clear pattern", self.clear_pattern)
        if len(self.song.tracks) < MAX_TRACKS:
            self.sidebar.add_button("Add track", self.add_track)

    def show_duration(self):
        minutes, seconds = divmod(round(self.song.seconds()), 60)
        self.duration_note.SetLabel(f"The whole song takes {minutes}:{seconds:02d}")

    def set_mode(self, index):
        was_playing = self.player.playing
        self.player.stop()
        self.player.mode = MODES[index]
        if was_playing:
            self.player.play()

    def set_tempo(self, tempo):
        self.song.tempo = tempo
        self.show_duration()

    def set_song_length(self, bars):
        self.song.bars = int(bars)
        # začátek přehrávání nesmí zůstat za koncem zkrácené písně
        self.player.start_bar = min(self.player.start_bar, self.song.bars - 1)
        self.show_duration()
        self.timeline.redraw()

    def preview_note(self, pitch):
        channel = self.track.instrument.channel
        self.engine.note_on(channel, pitch)
        wx.CallLater(PREVIEW_MS, self.engine.note_off, channel, pitch)

    def set_pattern(self, index):
        self.track.current = PATTERN_NAMES[index]
        self.refresh()

    def set_pattern_bars(self, index):
        self.track.current_pattern().set_bars(PATTERN_BARS[index])
        self.redraw_views()

    def clear_pattern(self):
        bars = self.track.current_pattern().bars
        self.track.patterns[self.track.current] = Pattern(bars)
        self.redraw_views()

    def add_track(self):
        self.on_tracks_changed(self.song.add_track())

    def toggle_mute(self, track):
        track.muted = not track.muted
        self.refresh()

    def duplicate_track(self):
        copy = session.duplicate_track(self.song, self.track)
        if copy is None:
            wx.MessageBox(f"The song can have at most {MAX_TRACKS} tracks.", "Duplicate track")
        else:
            self.on_tracks_changed(copy)

    def remove_track(self):
        if len(self.song.tracks) == 1:
            wx.MessageBox("The song needs at least one track.", "Remove track")
        elif confirm(self, f"Remove {self.track.name} with its sound and patterns?",
                     "Remove track", action="Remove"):
            self.song.remove_track(self.track)
            self.on_tracks_changed(self.song.tracks[0])
