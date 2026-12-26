"""klaviatura: ukazuje znějící noty a jde na ni hrát myší"""

from dataclasses import dataclass

from sirens.notes import NOTES_IN_OCTAVE, is_black_key, note_name
from sirens.ui import theme
from sirens.ui.canvas import Canvas

OCTAVES = 3
WHITE_KEYS = 7 * OCTAVES
HINT_HEIGHT = 22


@dataclass
class PianoKey:
    pitch: int
    x: float
    y: float
    width: float
    height: float
    is_black: bool

    def contains(self, x, y):
        return self.x <= x < self.x + self.width and self.y <= y < self.y + self.height


class PianoView(Canvas):
    HEIGHT = 96

    def __init__(self, parent, keyboard):
        super().__init__(parent, self.HEIGHT)
        self.keyboard = keyboard
        self.mouse_pitch = None
        self.drawn_state = None

    def update(self):
        # překreslí se jen po změně, šetří procesor
        state = (set(self.keyboard.sounding), self.keyboard.octave)
        if state != self.drawn_state:
            self.drawn_state = state
            self.redraw()

    def piano_keys(self):
        """nejdřív bílé klávesy, černé leží na nich"""
        total_width, total_height = self.GetClientSize()
        height = total_height - HINT_HEIGHT
        white_width = total_width / WHITE_KEYS
        black_width = white_width * 0.64
        lowest = self.keyboard.lowest_pitch()
        white, black = [], []
        for pitch in range(lowest, lowest + OCTAVES * NOTES_IN_OCTAVE):
            x = len(white) * white_width
            if is_black_key(pitch):
                black_x = x - black_width / 2
                black.append(PianoKey(pitch, black_x, HINT_HEIGHT, black_width, height * 0.6, is_black=True))
            else:
                white.append(PianoKey(pitch, x, HINT_HEIGHT, white_width, height, is_black=False))
        return white + black

    def pitch_at(self, x, y):
        # odzadu, černá klávesa má přednost před bílou pod ní
        for key in reversed(self.piano_keys()):
            if key.contains(x, y):
                return key.pitch
        return None

    def mouse_pressed(self, x, y):
        self.mouse_pitch = self.pitch_at(x, y)
        if self.mouse_pitch is not None:
            self.keyboard.press(self.mouse_pitch)

    def mouse_dragged(self, x, y):
        pitch = self.pitch_at(x, y)
        # tažením se hraje po klávesách, v Hold ne, to by jich zůstala znít spousta
        if pitch != self.mouse_pitch and not self.keyboard.hold:
            self.mouse_released(x, y)
            self.mouse_pressed(x, y)

    def mouse_released(self, x, y):
        if self.mouse_pitch is not None:
            self.keyboard.release(self.mouse_pitch)
            self.mouse_pitch = None

    def draw(self, pen, width, height):
        lowest_note = note_name(self.keyboard.lowest_pitch())
        pen.text(f"Play with keys A to K.   X / C = octave down / up (A is now {lowest_note}).",
                 0, 7, theme.TEXT_DIM, size=10)
        for key in self.piano_keys():
            if key.pitch in self.keyboard.sounding:
                color = theme.TEXT_MUTED
            elif key.is_black:
                color = theme.BACKGROUND
            else:
                color = theme.TEXT
            pen.framed_box(key.x, key.y, key.width, key.height, color, theme.BORDER, radius=3)
