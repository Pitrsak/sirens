"""panel vpravo, stránka ho při změně smaže a postaví znova"""

import wx

from sirens.ui import theme
from sirens.ui.slider import Slider
from sirens.ui.widgets import Button, Caption, ChoiceRow, TextButton, divider, label


class Sidebar(wx.ScrolledWindow):
    """jen staví ovládání z PARAMS a volá owner.set"""
    WIDTH = 340
    MARGIN = 16
    GAP = 12

    def __init__(self, parent):
        super().__init__(parent)
        self.SetBackgroundColour(theme.SIDEBAR)
        self.SetMinSize((self.WIDTH, -1))
        self.SetScrollRate(0, 12)
        self.column = wx.BoxSizer(wx.VERTICAL)
        self.SetSizer(self.column)

    def clear(self):
        self.column.Clear(delete_windows=True)

    def finish(self):
        self.column.AddSpacer(self.MARGIN)
        self.Layout()
        self.FitInside()  # přepočítá, jak daleko jde rolovat

    def fit_height(self):
        """panel bude vysoký přesně podle obsahu, takže se v něm neroluje"""
        self.SetMinSize((self.WIDTH, self.column.GetMinSize().Height))

    def add_heading(self, title, buttons=()):
        """buttons: dvojice (text, funkce)"""
        if not self.column.IsEmpty():
            self.column.AddSpacer(self.MARGIN)
            self.column.Add(divider(self), 0, wx.EXPAND)
        row = wx.BoxSizer(wx.HORIZONTAL)
        row.Add(Caption(self, title), 1, wx.ALIGN_CENTER_VERTICAL)
        for text, on_click in buttons:
            row.Add(TextButton(self, text, on_click), 0, wx.ALIGN_CENTER_VERTICAL | wx.LEFT, 8)
        self.add_row(row)

    def add_row(self, content):
        self.column.AddSpacer(self.GAP)
        self.column.Add(content, 0, wx.EXPAND | wx.LEFT | wx.RIGHT, self.MARGIN)

    def add_controls(self, owner):
        """owner: blok zvuku, nástroj nebo vrstva obrazu"""
        for param in owner.PARAMS:
            # name=param.label si zapamatuje tenhle popisek, bez toho by všechny lambdy
            # měnily ten poslední z cyklu
            self.add_control(param, owner.get(param.label),
                             on_change=lambda value, name=param.label: owner.set(name, value))

    def add_control(self, param, value, on_change):
        if param.choices:
            self.add_choice(param.label, param.choices, round(value), on_change, param.help)
        else:
            slider = Slider(self, param, value, on_change)
            slider.SetToolTip(param.help)
            self.add_row(slider)

    def add_choice(self, text, choices, selected, on_change, help=""):
        row = ChoiceRow(self, text, choices, selected, on_change)
        row.SetToolTip(help)
        self.add_row(row)

    def add_dropdown(self, text, choices, selected, on_change):
        dropdown = wx.Choice(self, choices=choices)
        dropdown.SetSelection(selected)
        dropdown.Bind(wx.EVT_CHOICE, lambda event: wx.CallAfter(on_change, dropdown.GetSelection()))
        self.add_with_label(text, dropdown)

    def add_text_field(self, text, value, on_change):
        field = wx.TextCtrl(self, value=value, style=wx.BORDER_SIMPLE)
        field.SetBackgroundColour(theme.VALUE_BOX)
        field.SetForegroundColour(theme.TEXT)
        field.SetFont(theme.font())
        field.Bind(wx.EVT_TEXT, lambda event: on_change(field.GetValue().strip()))
        self.add_with_label(text, field)

    def add_with_label(self, text, control):
        text_label = label(self, text)
        text_label.SetMinSize((ChoiceRow.LABEL_WIDTH, -1))
        row = wx.BoxSizer(wx.HORIZONTAL)
        row.Add(text_label, 0, wx.ALIGN_CENTER_VERTICAL)
        row.Add(control, 1, wx.ALIGN_CENTER_VERTICAL)
        self.add_row(row)

    def add_button(self, text, on_click):
        button = Button(self, text, on_click)
        self.column.AddSpacer(self.MARGIN)
        self.column.Add(button, 0, wx.LEFT, self.MARGIN)
        return button

    def add_note(self, text):
        note = label(self, text, color=theme.TEXT_DIM)
        note.Wrap(self.WIDTH - 3 * self.MARGIN)
        self.add_row(note)
        return note
