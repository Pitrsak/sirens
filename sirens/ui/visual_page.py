"""záložka Visual: náhled obrazu, vrstvy vpravo a zobrazení přes celou obrazovku"""
from sirens.ui.fullscreen import FullscreenWindow
from sirens.ui.page import Page
from sirens.ui.stack_editor import StackEditor
from sirens.ui.views import PictureView
from sirens.visual.layers import ALL_LAYERS
from sirens.visual.painter import Painter


class VisualPage(Page):
    def __init__(self, parent):
        super().__init__(parent)
        self.painter = Painter()
        self.fullscreen = None
        self.view = PictureView(self)
        self.add_to_main(self.view, stretch=True)
        self.add_fullscreen_button()
        self.stack_editor = StackEditor(self.sidebar, "Add layer", ALL_LAYERS, on_change=self.refresh)
        self.refresh()

    def add_fullscreen_button(self):
        fixed_sidebar = self.add_fixed_sidebar()
        fixed_sidebar.add_heading("Visual")
        fixed_sidebar.add_button("Fullscreen", self.open_fullscreen)
        fixed_sidebar.finish()
        fixed_sidebar.fit_height()

    def refresh(self):
        self.sidebar.clear()
        self.stack_editor.add_to_sidebar(
            self.painter,
            empty_hint="The picture is black. Add a shape (Ring or Particles) and effects below it. "
                       "Feedback at the top makes trails.")
        self.sidebar.finish()

    def is_visible(self):
        """obraz se musí počítat i na jiné záložce, když běží celá obrazovka"""
        return self.IsShown() or self.fullscreen is not None

    def update(self, analyzer, seconds_passed):
        picture = self.painter.render(analyzer, seconds_passed)
        if self.IsShown():
            self.view.show(picture)
        if self.fullscreen:
            self.fullscreen.view.show(picture)

    def open_fullscreen(self):
        if self.fullscreen is None:
            self.fullscreen = FullscreenWindow(self.GetTopLevelParent(), on_close=self.fullscreen_closed)
        self.fullscreen.Raise()

    def fullscreen_closed(self):
        self.fullscreen = None

    def close(self):
        if self.fullscreen:
            self.fullscreen.Destroy()
