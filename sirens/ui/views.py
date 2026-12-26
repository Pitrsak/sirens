"""osciloskop, spektrum a náhled obrazu"""

import math

import wx

from sirens.audio.analyzer import SILENCE_DB
from sirens.ui import theme
from sirens.ui.canvas import Canvas

MARGIN = 14
TOP = 34
LOWEST_HZ = 20
HIGHEST_HZ = 20000


class GraphView(Canvas):
    TITLE = ""
    info = ""

    def draw(self, pen, width, height):
        pen.framed_box(0, 0, width, height, theme.VIEWPORT, theme.BORDER, radius=12)
        pen.caption(self.TITLE, MARGIN, 18)
        pen.text(self.info, width - MARGIN, 18, theme.TEXT_MUTED, size=10, align="right")
        self.left, self.right = MARGIN, width - MARGIN
        self.top, self.bottom = TOP, height - MARGIN
        self.draw_content(pen)

    def draw_content(self, pen):
        pass


class ScopeView(GraphView):
    TITLE = "Scope"
    samples = ()
    duration_ms = 0

    def show(self, samples, sample_rate, peak_db):
        self.samples = samples
        self.duration_ms = 1000 * len(samples) / sample_rate
        level = f"peak {peak_db:.1f} dB" if peak_db > SILENCE_DB else "silence"
        # měřeno před Masterem, varuje před ořezem při plné hlasitosti
        warning = "   CLIP" if peak_db > -0.1 else ""
        self.info = f"{level}   {self.duration_ms:.1f} ms{warning}"
        self.redraw()

    def y_of(self, value):
        middle = (self.top + self.bottom) / 2
        half_height = (self.bottom - self.top) / 2
        value = max(-1, min(1, value))
        return middle - value * half_height * 0.9  # 0.9 nechá kousek místa nahoře a dole

    def x_of(self, ms):
        return self.left + (self.right - self.left) * ms / self.duration_ms

    def draw_content(self, pen):
        for value in (-1, -0.5, 0.5, 1):
            pen.line(self.left, self.y_of(value), self.right, self.y_of(value), theme.GRID)
        for ms in range(1, int(self.duration_ms) + 1):
            pen.line(self.x_of(ms), self.top, self.x_of(ms), self.bottom, theme.GRID)
        pen.line(self.left, self.y_of(0), self.right, self.y_of(0), theme.BORDER)
        if len(self.samples) > 1:
            ms_per_sample = self.duration_ms / len(self.samples)
            points = [(self.x_of(i * ms_per_sample), self.y_of(value))
                      for i, value in enumerate(self.samples)]
            pen.curve(points, theme.ACCENT)


class SpectrumView(GraphView):
    TITLE = "Spectrum"
    freqs = ()
    levels_db = ()

    def show(self, freqs, levels_db, peak_hz):
        self.freqs = freqs
        self.levels_db = levels_db
        self.info = f"strongest {peak_hz:.1f} Hz" if peak_hz else "silence"
        self.redraw()

    def x_of(self, hz):
        # logaritmická osa, každá oktáva je stejně široká, tak jak ji slyšíme
        position = math.log(hz / LOWEST_HZ) / math.log(HIGHEST_HZ / LOWEST_HZ)
        return self.left + (self.right - self.left) * position

    def y_of(self, db):
        db = max(SILENCE_DB, min(0, db))
        return self.top + (self.bottom - self.top) * db / SILENCE_DB

    def draw_content(self, pen):
        self.draw_grid(pen)
        points = [(self.x_of(hz), self.y_of(db)) for hz, db in zip(self.freqs, self.levels_db)
                  if LOWEST_HZ <= hz <= HIGHEST_HZ]
        if points:
            first_x, last_x = points[0][0], points[-1][0]
            area = [(first_x, self.bottom)] + points + [(last_x, self.bottom)]
            pen.filled_shape(area, theme.see_through(theme.ACCENT, 18))
            pen.curve(points, theme.ACCENT, width=1.5)

    def draw_grid(self, pen):
        for hz in (50, 200, 500, 2000, 5000):
            pen.line(self.x_of(hz), self.top, self.x_of(hz), self.bottom, theme.GRID)
        for hz, text in ((100, "100"), (1000, "1k"), (10000, "10k")):
            pen.line(self.x_of(hz), self.top, self.x_of(hz), self.bottom, theme.BORDER)
            pen.text(text, self.x_of(hz) + 3, self.bottom - 8, theme.TEXT_DIM, size=9)
        for db in (-20, -40, -60, -80):
            pen.line(self.left, self.y_of(db), self.right, self.y_of(db), theme.GRID)
            pen.text(str(db), self.left + 3, self.y_of(db) + 8, theme.TEXT_DIM, size=9)


def to_bitmap(picture):
    # FromBuffer bere přímo pole RGB bajtů (výška x šířka x 3)
    height, width, _ = picture.shape
    return wx.Bitmap.FromBuffer(width, height, picture)


class PictureView(GraphView):
    TITLE = "Visual"
    bitmap = None

    def show(self, picture):
        self.bitmap = to_bitmap(picture)
        self.info = f"{self.bitmap.Width} x {self.bitmap.Height}"
        self.redraw()

    def draw_content(self, pen):
        if self.bitmap:
            pen.picture(self.bitmap, self.left, self.top, self.right - self.left, self.bottom - self.top)
