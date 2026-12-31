"""vodorovný posuvník, klik na číslo ho dovolí přepsat"""

import wx

from sirens.ui import theme
from sirens.ui.canvas import Canvas


def format_number(number, whole):
    size = abs(number)
    if whole or size >= 100:
        return f"{number:.0f}"
    if size >= 10:
        return f"{number:.1f}"
    if size >= 0.1 or size == 0:
        return f"{number:.2f}"
    return f"{number:.3f}"


class Slider(Canvas):
    HEIGHT = 28
    BOX_WIDTH = 64
    UNIT_WIDTH = 26
    GAP = 6
    WHEEL_STEP = 0.01  # podíl pruhu na krok kolečka, když posuvník nemá vlastní step

    def __init__(self, parent, param, value, on_change):
        super().__init__(parent, self.HEIGHT)
        self.param = param
        self.value = value
        self.on_change = on_change
        self.number_field = None
        self.dragging = False

    def set_value(self, value):
        self.value = self.param.closest_allowed(value)
        self.on_change(self.value)
        self.redraw()

    def set_position(self, position):
        position = min(1, max(0, position))
        self.set_value(self.param.value_at(position))

    def number_text(self):
        return format_number(self.value, whole=self.param.step >= 1)

    def bar_width(self):
        return self.GetClientSize().Width - self.GAP - self.BOX_WIDTH - self.UNIT_WIDTH

    def box_left(self):
        return self.bar_width() + self.GAP

    def mouse_moved(self, x, y):
        is_over_bar = x < self.bar_width()
        self.SetCursor(wx.Cursor(wx.CURSOR_SIZEWE if is_over_bar else wx.CURSOR_IBEAM))

    def mouse_pressed(self, x, y):
        self.dragging = x < self.bar_width()
        if self.dragging:
            self.mouse_dragged(x, y)

    def mouse_dragged(self, x, y):
        if self.dragging:
            self.set_position(x / self.bar_width())

    def mouse_released(self, x, y):
        if not self.dragging and x >= self.bar_width():
            self.open_number_field()
        self.dragging = False

    def double_clicked(self, x, y):
        if x < self.bar_width():
            self.set_value(self.param.default)

    def wheel_turned(self, steps):
        if self.param.step:
            self.set_value(self.value + steps * self.param.step)
        else:
            self.set_position(self.param.position_of(self.value) + steps * self.WHEEL_STEP)

    def open_number_field(self):
        if self.number_field:
            return
        self.number_field = wx.TextCtrl(self, value=self.number_text(),
                                        pos=(self.box_left() + 4, 5),
                                        size=(self.BOX_WIDTH - 8, self.HEIGHT - 10),
                                        style=wx.TE_PROCESS_ENTER | wx.TE_RIGHT | wx.BORDER_NONE)
        self.number_field.SetBackgroundColour(theme.VALUE_BOX)
        self.number_field.SetForegroundColour(theme.TEXT)
        self.number_field.SetFont(theme.font(11, bold=True))
        self.number_field.Bind(wx.EVT_TEXT_ENTER, lambda event: self.close_number_field())
        self.number_field.Bind(wx.EVT_KILL_FOCUS, lambda event: self.close_number_field())
        self.number_field.Bind(wx.EVT_CHAR_HOOK, self.on_number_field_key)
        self.number_field.SelectAll()
        self.number_field.SetFocus()

    def on_number_field_key(self, event):
        if event.GetKeyCode() == wx.WXK_ESCAPE:
            self.number_field.SetValue(self.number_text())
            self.close_number_field()
        else:
            event.Skip()

    def close_number_field(self):
        # může přijít Enter i ztráta fokusu, druhé volání už políčko nenajde
        if not self.number_field:
            return
        # povolíme i českou desetinnou čárku
        typed = self.number_field.GetValue().replace(",", ".")
        # políčko nejde zrušit uvnitř jeho vlastní události
        wx.CallAfter(self.number_field.Destroy)
        self.number_field = None
        self.redraw()
        # v políčku je zaokrouhlené číslo, proto ho ukládám, jen když ho někdo změnil
        if typed != self.number_text():
            try:
                self.set_value(float(typed))
            except ValueError:
                wx.Bell()

    def draw(self, pen, width, height):
        self.draw_bar(pen, height)
        self.draw_number(pen, height)
        unit_left = self.box_left() + self.BOX_WIDTH + 5
        pen.text(self.param.unit, unit_left, height / 2, theme.TEXT_DIM, size=10)

    def draw_bar(self, pen, height):
        bar_width = self.bar_width()
        filled_width = bar_width * self.param.position_of(self.value)
        fill_color = theme.SLIDER_FILL_HOT if self.mouse_over else theme.SLIDER_FILL
        pen.box(0, 0, bar_width, height, theme.SLIDER_TRACK, radius=4)
        # výplň je celý pruh oříznutý v místě hodnoty, proto má pravý okraj rovný
        pen.draw_only_inside(0, 0, filled_width, height)
        pen.box(0, 0, bar_width, height, fill_color, radius=4)
        pen.draw_everywhere()
        pen.text(self.param.label, 10, height / 2, theme.TEXT_MUTED)

    def draw_number(self, pen, height):
        pen.framed_box(self.box_left(), 0, self.BOX_WIDTH, height, theme.VALUE_BOX, theme.BORDER, radius=4)
        if not self.number_field:
            number_right = self.box_left() + self.BOX_WIDTH - 8
            pen.text(self.number_text(), number_right, height / 2, bold=True, align="right")
