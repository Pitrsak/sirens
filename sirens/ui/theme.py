"""barvy a písmo celé aplikace"""
import wx

BACKGROUND = wx.Colour(9, 9, 11)
SIDEBAR = wx.Colour(18, 18, 18)
VIEWPORT = wx.Colour(4, 5, 8)
BORDER = wx.Colour(36, 36, 40)
GRID = wx.Colour(28, 28, 32)

TEXT = wx.Colour(244, 244, 245)
TEXT_MUTED = wx.Colour(161, 161, 170)
TEXT_DIM = wx.Colour(90, 90, 98)
ACCENT = wx.Colour(255, 255, 255)
ERROR = wx.Colour(244, 63, 94)

SLIDER_TRACK = wx.Colour(30, 30, 32)
SLIDER_FILL = wx.Colour(58, 58, 62)
SLIDER_FILL_HOT = wx.Colour(74, 74, 80)
VALUE_BOX = wx.Colour(11, 11, 12)


def see_through(color, alpha):
    return wx.Colour(color.Red(), color.Green(), color.Blue(), alpha)


def font(size=11, bold=False):
    # na macOS je 1 bod 1 pixel, jinde 96/72 pixelu
    # bez přepočtu by byl text o třetinu větší a nevešel by se
    if wx.Platform != "__WXMAC__":
        size = size * 72 / 96
    return wx.Font(wx.FontInfo(size).Family(wx.FONTFAMILY_SWISS).Bold(bold))
