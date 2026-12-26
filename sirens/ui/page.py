"""rozložení záložky: hlavní sloupec vlevo, ovládání vpravo"""

import wx

from sirens.ui import theme
from sirens.ui.sidebar import Sidebar
from sirens.ui.widgets import divider


class Page(wx.Panel):
    MARGIN = 20

    def __init__(self, parent):
        super().__init__(parent)
        self.SetBackgroundColour(theme.BACKGROUND)
        self.main_column = wx.BoxSizer(wx.VERTICAL)
        self.sidebar = Sidebar(self)
        self.right_column = wx.BoxSizer(wx.VERTICAL)
        self.right_column.Add(self.sidebar, 1, wx.EXPAND)

        row = wx.BoxSizer(wx.HORIZONTAL)
        row.Add(self.main_column, 1, wx.EXPAND | wx.BOTTOM, self.MARGIN)
        row.Add(divider(self, vertical=True), 0, wx.EXPAND)
        row.Add(self.right_column, 0, wx.EXPAND)
        self.SetSizer(row)

    def add_to_main(self, content, stretch=False):
        self.main_column.Add(content, 1 if stretch else 0,
                             wx.EXPAND | wx.LEFT | wx.RIGHT | wx.TOP, self.MARGIN)

    def add_fixed_sidebar(self):
        """panel nad tím hlavním, zůstává vidět i při rolování"""
        fixed_sidebar = Sidebar(self)
        self.right_column.Insert(0, fixed_sidebar, 0, wx.EXPAND)
        self.right_column.Insert(1, divider(self), 0, wx.EXPAND)
        return fixed_sidebar
