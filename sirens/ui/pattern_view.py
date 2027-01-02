"""mřížka not jednoho patternu, dole síla úhozu (velocity)"""

from sirens.notes import NOTES_IN_OCTAVE, is_black_key, note_name
from sirens.song import BEATS_PER_BAR, STEPS_PER_BAR, TICKS_PER_STEP, Note
from sirens.ui import theme
from sirens.ui.canvas import Canvas

ROWS = 24  # kolik půltónů je vidět
NAMES_WIDTH = 44
HEADER_HEIGHT = 20
VELOCITY_HEIGHT = 44
VELOCITY_GAP = 6
MAX_PITCH = 127
MAX_VELOCITY = 127


class PatternView(Canvas):
    def __init__(self, parent, player, track, play_preview):
        super().__init__(parent, background=theme.VIEWPORT)
        self.player = player
        self.track = track
        self.play_preview = play_preview
        self.stretched_note = None
        self.setting_velocity = False

    def step_width(self):
        return (self.GetClientSize().Width - NAMES_WIDTH) / self.track.current_pattern().steps()

    def row_height(self):
        return (self.grid_bottom() - HEADER_HEIGHT) / ROWS

    def grid_bottom(self):
        return self.velocity_top() - VELOCITY_GAP

    def velocity_top(self):
        return self.GetClientSize().Height - VELOCITY_HEIGHT

    def highest_pitch(self):
        return self.track.view_low + ROWS - 1

    def x_of(self, step):
        return NAMES_WIDTH + step * self.step_width()

    def y_of(self, pitch):
        return HEADER_HEIGHT + (self.highest_pitch() - pitch) * self.row_height()

    def step_at(self, x):
        return int((x - NAMES_WIDTH) // self.step_width())

    def pitch_at(self, y):
        return self.highest_pitch() - int((y - HEADER_HEIGHT) // self.row_height())

    def is_visible(self, pitch):
        return self.track.view_low <= pitch <= self.highest_pitch()

    def mouse_pressed(self, x, y):
        if x < NAMES_WIDTH or y < HEADER_HEIGHT:
            return
        if y >= self.velocity_top():
            self.setting_velocity = True
            self.set_velocity(x, y)
        elif y < self.grid_bottom():
            self.add_or_remove_note(self.step_at(x), self.pitch_at(y))

    def mouse_dragged(self, x, y):
        if self.setting_velocity:
            self.set_velocity(x, y)
        elif self.stretched_note:
            self.stretch_note(self.step_at(x))

    def mouse_released(self, x, y):
        self.stretched_note = None
        self.setting_velocity = False

    def double_clicked(self, x, y):
        # rychlý dvojklik nemá notu přidat a hned zase smazat
        pass

    def wheel_turned(self, steps):
        highest_view_low = MAX_PITCH - ROWS + 1
        self.track.view_low = min(highest_view_low, max(0, self.track.view_low + steps))
        self.redraw()

    def add_or_remove_note(self, step, pitch):
        pattern = self.track.current_pattern()
        clicked_note = pattern.note_at(step, pitch)
        if clicked_note:
            pattern.notes.remove(clicked_note)
        else:
            self.stretched_note = Note(step, pitch, length=1)
            pattern.notes.append(self.stretched_note)
            self.play_preview(pitch)
        self.redraw()

    def stretch_note(self, step):
        first_step = self.stretched_note.step
        last_step = self.track.current_pattern().steps() - 1
        end = min(last_step, max(first_step, step))
        self.stretched_note.length = end - first_step + 1
        self.redraw()

    def set_velocity(self, x, y):
        height_from_bottom = self.GetClientSize().Height - y
        velocity = round(MAX_VELOCITY * height_from_bottom / VELOCITY_HEIGHT)
        for note in self.track.current_pattern().notes:
            if note.step == self.step_at(x):
                # v MIDI velocity 0 znamená vypnutí noty
                note.velocity = min(MAX_VELOCITY, max(1, velocity))
        self.redraw()

    def draw(self, pen, width, height):
        self.draw_rows(pen, width)
        self.draw_columns(pen, height)
        self.draw_playhead(pen, height)
        self.draw_notes(pen)
        self.draw_velocities(pen, width, height)

    def draw_rows(self, pen, width):
        for pitch in range(self.track.view_low, self.highest_pitch() + 1):
            y = self.y_of(pitch)
            if is_black_key(pitch):
                pen.box(NAMES_WIDTH, y, width - NAMES_WIDTH, self.row_height(), theme.BACKGROUND)
            if pitch % NOTES_IN_OCTAVE == 0:
                bottom = y + self.row_height()
                pen.line(NAMES_WIDTH, bottom, width, bottom, theme.BORDER)
                pen.text(note_name(pitch), 6, y + self.row_height() / 2, theme.TEXT_DIM, size=9)

    def draw_columns(self, pen, height):
        steps_per_beat = STEPS_PER_BAR // BEATS_PER_BAR
        for step in range(self.track.current_pattern().steps()):
            x = self.x_of(step)
            color = theme.GRID
            if step % steps_per_beat == 0:
                bar, beat = divmod(step // steps_per_beat, BEATS_PER_BAR)
                pen.text(f"{bar + 1}.{beat + 1}", x + 3, HEADER_HEIGHT / 2, theme.TEXT_DIM, size=9)
                color = theme.TEXT_DIM if beat == 0 else theme.BORDER
            pen.line(x, HEADER_HEIGHT, x, self.grid_bottom(), color)
            pen.line(x, self.velocity_top(), x, height, color)

    def draw_playhead(self, pen, height):
        if self.player.playing and self.player.mode == "Loop":
            step = self.player.playing_tick // TICKS_PER_STEP % self.track.current_pattern().steps()
            color = theme.see_through(theme.ACCENT, 25)
            pen.box(self.x_of(step), HEADER_HEIGHT, self.step_width(), height, color)

    def draw_notes(self, pen):
        for note in self.track.current_pattern().notes:
            if self.is_visible(note.pitch):
                # slabší nota je průhlednější, ale krytí má aspoň 60 z 255, aby byla pořád vidět
                alpha = 60 + round(195 * note.velocity / MAX_VELOCITY)
                pen.box(self.x_of(note.step) + 1, self.y_of(note.pitch) + 1,
                        note.length * self.step_width() - 2, self.row_height() - 2,
                        theme.see_through(theme.ACCENT, alpha), radius=3)

    def draw_velocities(self, pen, width, height):
        pen.line(NAMES_WIDTH, self.velocity_top(), width, self.velocity_top(), theme.BORDER)
        pen.text("Vel", 6, height - VELOCITY_HEIGHT / 2, theme.TEXT_DIM, size=9)
        bar_width = max(2, min(6, self.step_width() - 2))
        for note in self.track.current_pattern().notes:
            bar_height = (VELOCITY_HEIGHT - 4) * note.velocity / MAX_VELOCITY
            pen.box(self.x_of(note.step) + 1, height - bar_height, bar_width, bar_height, theme.ACCENT)
