"""hlavní okno: záložky, Play, Open, Save, časovač na překreslování a automatické ukládání"""
import json
import time
from pathlib import Path

import wx

from sirens import session
from sirens.audio.player import Player
from sirens.song import Song
from sirens.ui import theme
from sirens.ui.keys import KeyboardPlayer
from sirens.ui.song_page import SongPage
from sirens.ui.sound_page import SoundPage
from sirens.ui.visual_page import VisualPage
from sirens.ui.widgets import Button, Caption, divider

FPS = 30
AUTOSAVE_SECONDS = 2
SONG_FILES = "Sirens songs (*.json)|*.json"


class MainFrame(wx.Frame):
    def __init__(self, engine):
        super().__init__(None, title="Sirens", size=(1280, 820))
        self.SetMinSize((1000, 680))
        self.engine = engine
        self.song = Song()
        self.song.add_track()
        self.player = Player(engine, self.song)
        self.keyboard = KeyboardPlayer(engine, on_space=self.toggle_playing)
        self.frame_number = 0
        self.last_frame_time = time.monotonic()
        self.last_autosave = ""  # naposledy uložený obsah, stejný znovu nezapisuju

        self.build_window()
        self.load_autosave()
        self.show_page("Sound")

        # časovač je hlavní smyčka aplikace
        self.timer = wx.Timer(self)
        self.Bind(wx.EVT_TIMER, self.on_timer, self.timer)
        self.Bind(wx.EVT_ACTIVATE, self.on_activate)
        self.Bind(wx.EVT_CLOSE, self.on_close)
        self.timer.Start(1000 // FPS)

    def build_window(self):
        self.content = wx.Panel(self)
        self.content.SetBackgroundColour(theme.BACKGROUND)
        self.sound_page = SoundPage(self.content, self.engine, self.song, self.keyboard, self.select_track)
        self.song_page = SongPage(self.content, self.engine, self.song, self.player,
                                  self.select_track, self.tracks_changed)
        self.visual_page = VisualPage(self.content)
        self.pages = {"Sound": self.sound_page, "Song": self.song_page, "Visual": self.visual_page}

        column = wx.BoxSizer(wx.VERTICAL)
        column.Add(self.build_header(), 0, wx.EXPAND | wx.TOP | wx.BOTTOM, 13)
        column.Add(divider(self.content), 0, wx.EXPAND)
        for page in self.pages.values():
            column.Add(page, 1, wx.EXPAND)
        self.content.SetSizer(column)

    def build_header(self):
        header = wx.BoxSizer(wx.HORIZONTAL)
        title = Caption(self.content, "Sirens", color=theme.TEXT, size=13, spacing=4)
        title.SetMinSize((100, 24))
        header.Add(title, 0, wx.ALIGN_CENTER_VERTICAL | wx.LEFT | wx.RIGHT, 24)
        self.tabs = {}
        for name in self.pages:
            # name=name si zapamatuje tenhle název, ne poslední z cyklu
            self.tabs[name] = Button(self.content, name, lambda name=name: self.show_page(name))
            header.Add(self.tabs[name], 0, wx.RIGHT, 8)
        header.AddStretchSpacer()
        self.play_button = Button(self.content, "Play", self.toggle_playing, bright=True)
        header.Add(Button(self.content, "Open", self.open_song), 0, wx.RIGHT, 8)
        header.Add(Button(self.content, "Save", self.save_song), 0, wx.RIGHT, 20)
        header.Add(self.play_button, 0, wx.RIGHT, 20)
        return header

    def show_page(self, name):
        for page_name, page in self.pages.items():
            page.Show(page_name == name)
            self.tabs[page_name].set_bright(page_name == name)
        self.pages[name].refresh()
        self.content.Layout()

    def select_track(self, track):
        self.keyboard.set_channel(track.instrument.channel)
        self.sound_page.select_track(track)
        self.song_page.select_track(track)

    def tracks_changed(self, selected_track):
        self.engine.play(self.song.outputs())
        self.select_track(selected_track)

    def toggle_playing(self):
        self.player.toggle()
        self.show_play_or_stop()

    def show_play_or_stop(self):
        self.play_button.set_text("Stop" if self.player.playing else "Play")
        self.song_page.redraw_views()
        self.content.Layout()

    def capture(self):
        return session.capture(self.song, self.visual_page.painter)

    def restore(self, data):
        self.player.stop()
        session.restore(data, self.song, self.visual_page.painter)
        self.visual_page.refresh()
        self.tracks_changed(self.song.tracks[0])
        self.show_play_or_stop()

    def load_autosave(self):
        try:
            self.restore(session.read(session.AUTOSAVE))
        except session.BROKEN_FILE_ERRORS:
            self.restore({})

    def autosave(self):
        data = self.capture()
        text = json.dumps(data)
        if text != self.last_autosave:
            session.write(session.AUTOSAVE, data)
            self.last_autosave = text

    def save_song(self):
        with wx.FileDialog(self, "Save", str(session.SONG_FOLDER), "my song.json", SONG_FILES,
                           wx.FD_SAVE | wx.FD_OVERWRITE_PROMPT) as dialog:
            if dialog.ShowModal() == wx.ID_OK:
                session.write(Path(dialog.GetPath()), self.capture())

    def open_song(self):
        with wx.FileDialog(self, "Open", str(session.SONG_FOLDER), "", SONG_FILES,
                           wx.FD_OPEN | wx.FD_FILE_MUST_EXIST) as dialog:
            if dialog.ShowModal() != wx.ID_OK:
                return
            # špatný soubor může restore přerušit v půlce, pak se vrátí původní stav
            before_opening = self.capture()
            try:
                self.restore(session.read(Path(dialog.GetPath())))
            except session.BROKEN_FILE_ERRORS:
                self.restore(before_opening)
                wx.MessageBox("This file is not a Sirens song.", "Open", wx.ICON_ERROR)

    def on_timer(self, event):
        now = time.monotonic()
        seconds_passed = now - self.last_frame_time
        self.last_frame_time = now

        analyzer = self.engine.analyzer
        has_new_sound = analyzer.update()
        if self.sound_page.IsShown():
            self.sound_page.update(analyzer, has_new_sound)
        if self.song_page.IsShown():
            self.song_page.update()
        if self.visual_page.is_visible():
            self.visual_page.update(analyzer, seconds_passed)

        self.frame_number += 1
        if self.frame_number % (AUTOSAVE_SECONDS * FPS) == 0:
            self.autosave()
            self.engine.forget_old_sounds()
            self.song.forget_old_sounds()

    def on_activate(self, event):
        if not event.GetActive():
            self.keyboard.window_lost_focus()
        event.Skip()

    def on_close(self, event):
        self.timer.Stop()
        self.autosave()
        self.player.stop()
        self.keyboard.close()
        self.visual_page.close()
        self.engine.close()
        event.Skip()
