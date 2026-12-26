"""časová osa: řádek pro každou stopu, sloupec pro každý takt"""

from sirens.song import TICKS_PER_BAR
from sirens.ui import theme
from sirens.ui.canvas import Canvas

NAMES_WIDTH = 130
MUTE_WIDTH = 28
HEADER_HEIGHT = 22
ROW_HEIGHT = 30
MIN_BAR_WIDTH = 14  # px, užší takty už ne, pak se v ose roluje
BARS_PER_WHEEL_STEP = 4
ERASE = None  # místo jména patternu, tažení pak maže


class TimelineView(Canvas):
    def __init__(self, parent, song, player, selected_track, on_select_track, on_mute):
        super().__init__(parent, background=theme.VIEWPORT)
        self.song = song
        self.player = player
        self.selected_track = selected_track
        self.on_select_track = on_select_track
        self.on_mute = on_mute
        self.first_bar = 0
        self.dragged_track = None
        self.pattern_to_place = ERASE
        self.fit_height()

    def fit_height(self):
        self.SetMinSize((-1, HEADER_HEIGHT + len(self.song.tracks) * ROW_HEIGHT + 8))

    def bar_width(self):
        bars_area = self.GetClientSize().Width - NAMES_WIDTH
        return max(MIN_BAR_WIDTH, bars_area / self.song.bars)

    def bars_on_screen(self):
        bars_area = self.GetClientSize().Width - NAMES_WIDTH
        return max(1, int(bars_area / self.bar_width()))

    def x_of(self, bar):
        return NAMES_WIDTH + (bar - self.first_bar) * self.bar_width()

    def y_of(self, row):
        return HEADER_HEIGHT + row * ROW_HEIGHT

    def bar_at(self, x):
        bar = self.first_bar + int((x - NAMES_WIDTH) // self.bar_width())
        return bar if x >= NAMES_WIDTH and 0 <= bar < self.song.bars else None

    def track_at(self, y):
        row = int((y - HEADER_HEIGHT) // ROW_HEIGHT)
        return self.song.tracks[row] if 0 <= row < len(self.song.tracks) else None

    def is_on_mute_button(self, x):
        return NAMES_WIDTH - MUTE_WIDTH < x < NAMES_WIDTH

    def scroll_to(self, bar):
        last_possible = max(0, self.song.bars - self.bars_on_screen())
        self.first_bar = min(last_possible, max(0, bar))

    def mouse_pressed(self, x, y):
        bar = self.bar_at(x)
        track = self.track_at(y)
        if y < HEADER_HEIGHT and bar is not None:
            self.player.start_bar = bar
        elif track and bar is not None:
            self.start_placing(track, bar)
        elif track and self.is_on_mute_button(x):
            self.on_mute(track)
        elif track:
            self.on_select_track(track)
        self.redraw()

    def mouse_dragged(self, x, y):
        self.place_pattern(self.bar_at(x))

    def mouse_released(self, x, y):
        self.dragged_track = None

    def double_clicked(self, x, y):
        # rychlý dvojklik nemá pattern vložit a hned zase smazat
        pass

    def wheel_turned(self, steps):
        self.scroll_to(self.first_bar - steps * BARS_PER_WHEEL_STEP)
        self.redraw()

    def start_placing(self, track, bar):
        # jestli se maže nebo vkládá, se rozhodne prvním klikem a platí pro celé tažení
        already_there = track.arrangement.get(bar) == track.current
        self.dragged_track = track
        self.pattern_to_place = ERASE if already_there else track.current
        self.place_pattern(bar)

    def place_pattern(self, bar):
        if self.dragged_track is None or bar is None:
            return
        if self.pattern_to_place is ERASE:
            self.dragged_track.arrangement.pop(bar, None)
        else:
            self.dragged_track.arrangement[bar] = self.pattern_to_place
        self.redraw()

    def draw(self, pen, width, height):
        self.follow_playhead()
        for row, track in enumerate(self.song.tracks):
            self.draw_name(pen, row, track, width)
        pen.draw_only_inside(NAMES_WIDTH, 0, width - NAMES_WIDTH, height)
        self.draw_bars(pen, height)
        for row, track in enumerate(self.song.tracks):
            self.draw_patterns(pen, row, track)
        self.draw_playhead(pen, height)
        pen.draw_everywhere()
        self.draw_scroll_indicator(pen, width)

    def is_playing(self):
        return self.player.playing and self.player.mode == "Song"

    def follow_playhead(self):
        bar = self.player.playing_tick // TICKS_PER_BAR
        is_on_screen = self.first_bar <= bar < self.first_bar + self.bars_on_screen()
        if self.is_playing() and not is_on_screen:
            self.scroll_to(bar)
        else:
            # po zkrácení písně nebo změně šířky okna nesmí osa zůstat za koncem
            self.scroll_to(self.first_bar)

    def draw_name(self, pen, row, track, width):
        y = self.y_of(row)
        if track is self.selected_track:
            pen.box(0, y, width, ROW_HEIGHT, theme.SLIDER_TRACK)
        name_color = theme.TEXT_DIM if track.muted else theme.TEXT
        mute_color = theme.ERROR if track.muted else theme.TEXT_DIM
        pen.text(track.name, 10, y + ROW_HEIGHT / 2, name_color, bold=track is self.selected_track)
        pen.text("M", NAMES_WIDTH - MUTE_WIDTH / 2, y + ROW_HEIGHT / 2, mute_color, size=10,
                 bold=True, align="center")

    def draw_bars(self, pen, height):
        for bar in range(self.first_bar, self.song.bars):
            x = self.x_of(bar)
            pen.line(x, HEADER_HEIGHT, x, height, theme.GRID if bar % 4 else theme.BORDER)
            if bar % 4 == 0:
                pen.text(str(bar + 1), x + 3, HEADER_HEIGHT / 2 - 1, theme.TEXT_DIM, size=9)
        pen.box(self.x_of(self.player.start_bar), HEADER_HEIGHT - 4, self.bar_width(), 3, theme.TEXT_MUTED)

    def draw_patterns(self, pen, row, track):
        y = self.y_of(row)
        color = theme.SLIDER_FILL if track.muted else theme.SLIDER_FILL_HOT
        for bar, name in track.arrangement.items():
            x = self.x_of(bar)
            # stejný pattern za sebou se kreslí jako jeden dlouhý blok
            continues = track.arrangement.get(bar - 1) == name
            gap = 0 if continues else 1
            pen.box(x + gap, y + 4, self.bar_width() - gap, ROW_HEIGHT - 8, color)
            if not continues or bar == self.first_bar:
                pen.text(name, x + 4, y + ROW_HEIGHT / 2, size=10, bold=True)

    def draw_playhead(self, pen, height):
        if self.is_playing():
            x = self.x_of(self.player.playing_tick / TICKS_PER_BAR)
            pen.line(x, 0, x, height, theme.ACCENT)

    def draw_scroll_indicator(self, pen, width):
        if self.bars_on_screen() < self.song.bars:
            pixels_per_bar = (width - NAMES_WIDTH) / self.song.bars
            pen.box(NAMES_WIDTH + self.first_bar * pixels_per_bar, 0,
                    self.bars_on_screen() * pixels_per_bar, 2, theme.TEXT_DIM)
