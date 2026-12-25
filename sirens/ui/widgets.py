"""drobné ovládací prvky"""

import wx

from sirens.ui import theme
from sirens.ui.canvas import Canvas


def label(parent, text, color=theme.TEXT_MUTED):
    static_text = wx.StaticText(parent, label=text)
    static_text.SetFont(theme.font())
    static_text.SetForegroundColour(color)
    return static_text


def divider(parent, vertical=False):
    line = wx.Panel(parent, size=(1, -1) if vertical else (-1, 1))
    line.SetBackgroundColour(theme.BORDER)
    return line


def confirm(parent, question, title, action):
    # tlačítka se jmenují podle toho, co udělají, u Yes / No se na macOS snadno klikne na modré No
    with wx.MessageDialog(parent, question, title, wx.YES_NO | wx.NO_DEFAULT | wx.ICON_WARNING) as dialog:
        dialog.SetYesNoLabels(action, "Cancel")
        return dialog.ShowModal() == wx.ID_YES


class Caption(Canvas):
    def __init__(self, parent, text, color=theme.TEXT_MUTED, size=9, spacing=1.5):
        super().__init__(parent, height=size + 10)
        self.text = text
        self.color = color
        self.size = size
        self.spacing = spacing

    def draw(self, pen, width, height):
        pen.caption(self.text, 0, height / 2, self.color, self.size, self.spacing)


class Button(Canvas):
    """bright = bílé tlačítko s černým textem"""
    HEIGHT = 30
    MIN_WIDTH = 72
    PADDING = 16
    TEXT_SIZE = 11
    BOLD = True

    def __init__(self, parent, text, on_click, bright=False):
        super().__init__(parent, self.HEIGHT)
        self.on_click = on_click
        self.bright = bright
        self.SetCursor(wx.Cursor(wx.CURSOR_HAND))
        self.SetFont(theme.font(self.TEXT_SIZE, self.BOLD))
        self.set_text(text)

    def set_text(self, text):
        self.text = text
        text_width = self.GetTextExtent(text).Width
        self.SetMinSize((max(self.MIN_WIDTH, text_width + 2 * self.PADDING), self.HEIGHT))
        self.redraw()

    def set_bright(self, bright):
        self.bright = bright
        self.redraw()

    def mouse_released(self, x, y):
        # CallAfter spustí akci až po doběhnutí téhle události, klik totiž může smazat i samo tlačítko
        if self.GetClientRect().Contains(x, y):
            wx.CallAfter(self.on_click)

    def draw(self, pen, width, height):
        if self.bright:
            color = theme.TEXT_MUTED if self.mouse_over else theme.ACCENT
            border_color = color
            text_color = theme.BACKGROUND
        else:
            color = self.background
            border_color = theme.TEXT_DIM if self.mouse_over else theme.BORDER
            text_color = theme.TEXT if self.mouse_over else theme.TEXT_MUTED
        pen.framed_box(0, 0, width, height, color, border_color, radius=6)
        pen.text(self.text, width / 2, height / 2, text_color,
                 self.TEXT_SIZE, self.BOLD, align="center")


class TextButton(Button):
    HEIGHT = 18
    MIN_WIDTH = 0
    PADDING = 2
    TEXT_SIZE = 10
    BOLD = False

    def draw(self, pen, width, height):
        color = theme.ERROR if self.mouse_over else theme.TEXT_DIM
        pen.text(self.text, width / 2, height / 2, color, self.TEXT_SIZE, self.BOLD, align="center")


class StatusPill(Canvas):
    HEIGHT = 34
    text = ""

    def show(self, text):
        self.text = text
        self.redraw()

    def draw(self, pen, width, height):
        pen.framed_box(0, 0, width, height, theme.VIEWPORT, theme.BORDER, radius=8)
        pen.text(self.text, 14, height / 2, theme.TEXT_MUTED)


class ChoiceRow(Canvas):
    HEIGHT = 26
    LABEL_WIDTH = 86

    def __init__(self, parent, text, choices, selected, on_change):
        super().__init__(parent, self.HEIGHT)
        self.text = text
        self.choices = choices
        self.selected = selected
        self.on_change = on_change
        self.SetCursor(wx.Cursor(wx.CURSOR_HAND))

    def choice_width(self):
        return (self.GetClientSize().Width - self.LABEL_WIDTH) / len(self.choices)

    def mouse_released(self, x, y):
        clicked = int((x - self.LABEL_WIDTH) // self.choice_width())
        if 0 <= clicked < len(self.choices) and clicked != self.selected:
            self.selected = clicked
            self.redraw()
            wx.CallAfter(self.on_change, clicked)

    def draw(self, pen, width, height):
        pen.text(self.text, 0, height / 2, theme.TEXT_MUTED)
        choice_width = self.choice_width()
        for i, choice in enumerate(self.choices):
            is_selected = i == self.selected
            x = self.LABEL_WIDTH + i * choice_width
            color = theme.SLIDER_FILL_HOT if is_selected else theme.SLIDER_TRACK
            text_color = theme.TEXT if is_selected else theme.TEXT_MUTED
            pen.framed_box(x, 0, choice_width - 2, height, color, theme.BORDER, radius=4)
            pen.text(choice, x + choice_width / 2, height / 2, text_color, size=10,
                     bold=is_selected, align="center")
