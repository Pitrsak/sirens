"""obraz přes celou obrazovku"""

import wx

from sirens.ui.canvas import Canvas
from sirens.ui.views import to_bitmap


class FullscreenView(Canvas):
    bitmap = None

    def __init__(self, parent, on_double_click):
        super().__init__(parent, background=wx.BLACK)
        self.on_double_click_action = on_double_click

    def show(self, picture):
        self.bitmap = to_bitmap(picture)
        self.redraw()

    def double_clicked(self, x, y):
        wx.CallAfter(self.on_double_click_action)

    def draw(self, pen, width, height):
        if self.bitmap:
            pen.picture(self.bitmap, 0, 0, width, height)


class FullscreenWindow(wx.Frame):
    def __init__(self, main_window, on_close):
        super().__init__(None, title="Sirens visual")
        self.on_close = on_close
        self.view = FullscreenView(self, on_double_click=self.Close)
        self.Bind(wx.EVT_CHAR_HOOK, self.on_key)
        self.Bind(wx.EVT_CLOSE, self.on_close_window)
        self.SetSize(self.best_display(main_window).GetGeometry())
        # na macOS skryté okno ShowFullScreen ignoruje, nejdřív Show
        self.Show()
        self.ShowFullScreen(True)

    def best_display(self, main_window):
        """projektor, pokud nějaký je, jinak stejná obrazovka"""
        # GetFromWindow vrací -1, když obrazovku nenajde
        main_display = max(0, wx.Display.GetFromWindow(main_window))
        for number in range(wx.Display.GetCount()):
            if number != main_display:
                return wx.Display(number)
        return wx.Display(main_display)

    def on_key(self, event):
        if event.GetKeyCode() == wx.WXK_ESCAPE:
            self.Close()
        else:
            event.Skip()

    def on_close_window(self, event):
        self.on_close()
        event.Skip()
