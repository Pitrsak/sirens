"""úpravy seznamu bloků nebo vrstev v pravém panelu"""

import wx

from sirens.audio.sources import SamplerBlock

SOUND_FILES = "Sound files (*.wav;*.aif;*.aiff;*.flac)|*.wav;*.aif;*.aiff;*.flac"


class StackEditor:
    def __init__(self, sidebar, add_button_text, item_classes, on_change):
        self.sidebar = sidebar
        self.add_button_text = add_button_text
        self.item_classes = item_classes
        self.on_change = on_change

    def add_to_sidebar(self, stack, empty_hint):
        self.stack = stack
        if not stack.items:
            self.sidebar.add_note(empty_hint)
        for item in stack.items:
            self.add_item(item)
        self.add_button = self.sidebar.add_button(self.add_button_text, self.choose_new_item)

    def add_item(self, item):
        title = item.NAME if item.enabled else f"{item.NAME} (off)"
        buttons = [
            ("Off" if item.enabled else "On", lambda: self.change(self.stack.toggle, item)),
            ("Up", lambda: self.change(self.stack.move_up, item)),
            ("Down", lambda: self.change(self.stack.move_down, item)),
            ("Remove", lambda: self.change(self.stack.remove, item)),
        ]
        if isinstance(item, SamplerBlock):
            buttons.insert(0, ("Load", lambda: self.load_sound_file(item)))
        self.sidebar.add_heading(title, buttons)
        if isinstance(item, SamplerBlock):
            self.sidebar.add_note(item.file_name() or "No sound file yet: click Load.")
        self.sidebar.add_controls(item)

    def change(self, action, item):
        action(item)
        self.on_change()

    def choose_new_item(self):
        sources = [item_class for item_class in self.item_classes if item_class.IS_SOURCE]
        effects = [item_class for item_class in self.item_classes if not item_class.IS_SOURCE]
        menu = wx.Menu()
        classes_in_menu = {}
        for item_class in sources + effects:
            if item_class is effects[0]:
                menu.AppendSeparator()
            menu_item = menu.Append(wx.ID_ANY, item_class.NAME)
            classes_in_menu[menu_item.GetId()] = item_class
        chosen = self.add_button.GetPopupMenuSelectionFromUser(menu)
        if chosen in classes_in_menu:
            self.change(self.stack.add, classes_in_menu[chosen])

    def load_sound_file(self, sampler):
        with wx.FileDialog(self.sidebar, "Load sound", wildcard=SOUND_FILES,
                           style=wx.FD_OPEN | wx.FD_FILE_MUST_EXIST) as dialog:
            if dialog.ShowModal() != wx.ID_OK:
                return
            try:
                sampler.load(dialog.GetPath())
            except Exception as error:
                # pyo hlásí nečitelný soubor různými výjimkami
                wx.MessageBox(f"Cannot load this file:\n{error}", "Load", wx.ICON_ERROR)
        self.on_change()
