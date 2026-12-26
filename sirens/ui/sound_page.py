"""záložka Sound: nástroj vybrané stopy"""

from pathlib import Path

import wx

from sirens import session
from sirens.audio.rack import ALL_BLOCKS
from sirens.param import Param
from sirens.ui.page import Page
from sirens.ui.piano import PianoView
from sirens.ui.stack_editor import StackEditor
from sirens.ui.views import ScopeView, SpectrumView
from sirens.ui.widgets import StatusPill, confirm

PRESET_FILES = "Sound presets (*.json)|*.json"
MASTER = Param("Master", low=0, high=1, default=0.5, help="Loudness of the whole song.")


class SoundPage(Page):
    def __init__(self, parent, engine, song, keyboard, on_select_track):
        super().__init__(parent)
        self.song = song
        self.track = song.tracks[0]
        self.keyboard = keyboard
        self.on_select_track = on_select_track
        self.copied_sound = None
        self.copied_from = ""

        self.scope = ScopeView(self)
        self.spectrum = SpectrumView(self)
        self.signal_path = StatusPill(self, StatusPill.HEIGHT)
        self.piano = PianoView(self, keyboard)
        self.add_to_main(self.scope, stretch=True)
        self.add_to_main(self.spectrum, stretch=True)
        self.add_to_main(self.signal_path)
        self.add_to_main(self.piano)
        self.add_output_controls(engine)
        self.stack_editor = StackEditor(self.sidebar, "Add block", ALL_BLOCKS, on_change=self.refresh)
        self.refresh()

    def add_output_controls(self, engine):
        output = self.add_fixed_sidebar()
        output.add_heading("Output")
        output.add_control(MASTER, MASTER.default, engine.set_volume)
        output.add_choice("Keys", ("Play", "Hold"), 0,
                          on_change=lambda selected: self.keyboard.set_hold(selected == 1),
                          help="Hold: a key keeps sounding until you press it again, "
                               "so you can move the sliders and hear the change.")
        output.finish()
        output.fit_height()

    def select_track(self, track):
        self.track = track
        self.refresh()

    def refresh(self):
        self.sidebar.clear()
        self.add_track_controls()
        self.sidebar.add_heading("Envelope")
        self.sidebar.add_controls(self.track.instrument)
        self.stack_editor.add_to_sidebar(
            self.track.instrument.rack,
            empty_hint="No sound yet. Add a source, for example Oscillator, and play it "
                       "with the keys A S D F G H J. Effects go below the source.")
        self.sidebar.finish()
        self.show_signal_path()

    def add_track_controls(self):
        names = [track.name for track in self.song.tracks]
        buttons = [("Copy sound", self.copy_sound)]
        if self.copied_sound:
            buttons.append(("Paste sound", self.paste_sound))
        self.sidebar.add_heading("Track", buttons)
        self.sidebar.add_dropdown("Edit", names, self.song.tracks.index(self.track), self.choose_track)
        self.sidebar.add_text_field("Name", self.track.name, self.rename_track)
        self.sidebar.add_heading("Preset", [
            ("Save", self.save_preset),
            ("Load", self.load_preset),
        ])

    def show_signal_path(self):
        blocks = self.track.instrument.rack.describe() or "empty"
        self.signal_path.show(f"{self.track.name}: {blocks}")

    def update(self, analyzer, has_new_sound):
        self.piano.update()
        if has_new_sound:
            self.scope.show(analyzer.scope(), analyzer.sample_rate, analyzer.peak_level_db())
            self.spectrum.show(analyzer.freqs, analyzer.spectrum, analyzer.peak_frequency())

    def choose_track(self, index):
        self.on_select_track(self.song.tracks[index])

    def rename_track(self, name):
        if name:
            self.track.name = name
            self.show_signal_path()

    def copy_sound(self):
        self.copied_sound = session.capture_sound(self.track)
        self.copied_from = self.track.name
        self.refresh()

    def paste_sound(self):
        if confirm(self, f"Replace the sound of {self.track.name} with the sound of {self.copied_from}?",
                   "Paste sound", action="Paste"):
            session.restore_sound(self.track, self.copied_sound)
            self.refresh()

    def save_preset(self):
        # lomítko v názvu souboru být nemůže, odděluje složky
        file_name = self.track.name.replace("/", "-") + ".json"
        with wx.FileDialog(self, "Save preset", str(session.PRESET_FOLDER), file_name, PRESET_FILES,
                           wx.FD_SAVE | wx.FD_OVERWRITE_PROMPT) as dialog:
            if dialog.ShowModal() == wx.ID_OK:
                session.write(Path(dialog.GetPath()), session.capture_sound(self.track))

    def load_preset(self):
        with wx.FileDialog(self, "Load preset", str(session.PRESET_FOLDER), "", PRESET_FILES,
                           wx.FD_OPEN | wx.FD_FILE_MUST_EXIST) as dialog:
            if dialog.ShowModal() != wx.ID_OK:
                return
            try:
                session.restore_sound(self.track, session.read(Path(dialog.GetPath())))
            except session.BROKEN_FILE_ERRORS:
                wx.MessageBox("This file is not a sound preset.", "Load preset", wx.ICON_ERROR)
        self.refresh()
