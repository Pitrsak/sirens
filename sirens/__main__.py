"""start aplikace: zvukový engine a hlavní okno"""

import wx

from sirens.audio.engine import AudioEngine
from sirens.ui.main_frame import MainFrame


def main():
    app = wx.App()
    engine = AudioEngine()
    window = MainFrame(engine)
    window.Show()
    app.MainLoop()


if __name__ == "__main__":
    main()
