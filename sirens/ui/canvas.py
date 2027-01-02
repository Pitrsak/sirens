"""základ ručně kreslených prvků"""

import cv2
import wx

from sirens.ui import theme


class Pen:
    """kreslení přes wx.GraphicsContext, umí vyhlazené hrany a průhlednost"""
    def __init__(self, dc):
        self.gc = wx.GraphicsContext.Create(dc)

    def box(self, x, y, width, height, color, radius=0):
        self.gc.SetPen(wx.TRANSPARENT_PEN)
        self.gc.SetBrush(wx.Brush(color))
        self.gc.DrawRoundedRectangle(x, y, width, height, min(radius, width / 2))

    def framed_box(self, x, y, width, height, color, border_color, radius):
        self.gc.SetPen(wx.Pen(border_color, 1))
        self.gc.SetBrush(wx.Brush(color))
        # posun o půl pixelu: čára pak leží přesně na jednom pixelu a není rozmazaná
        self.gc.DrawRoundedRectangle(x + 0.5, y + 0.5, width - 1, height - 1, radius)

    def line(self, x1, y1, x2, y2, color):
        self.gc.SetPen(wx.Pen(color, 1))
        self.gc.StrokeLine(x1, y1, x2, y2)

    def path(self, points):
        path = self.gc.CreatePath()
        path.MoveToPoint(points[0])
        for point in points[1:]:
            path.AddLineToPoint(point)
        return path

    def curve(self, points, color, width=2):
        self.gc.SetPen(self.gc.CreatePen(wx.GraphicsPenInfo(color).Width(width)))
        self.gc.StrokePath(self.path(points))

    def filled_shape(self, points, color):
        self.gc.SetBrush(wx.Brush(color))
        self.gc.FillPath(self.path(points))

    def text(self, text, x, middle_y, color=theme.TEXT, size=11, bold=False, align="left"):
        self.gc.SetFont(theme.font(size, bold), color)
        width, height = self.gc.GetTextExtent(text)
        if align == "center":
            x -= width / 2
        if align == "right":
            x -= width
        self.gc.DrawText(text, x, middle_y - height / 2)

    def caption(self, text, x, middle_y, color=theme.TEXT_MUTED, size=9, spacing=1.5):
        """wx neumí rozteč písmen, kreslím po jednom"""
        for letter in text.upper():
            self.text(letter, x, middle_y, color, size, bold=True)
            letter_width, _ = self.gc.GetTextExtent(letter)
            x += letter_width + spacing

    def picture(self, picture, x, y, width, height):
        """vykreslí pole RGB bajtů (výška x šířka x 3) do obdélníku
        obraz zvětší nebo zmenší, aby byl v obdélníku co největší, poměr stran zůstane
        """
        picture_height, picture_width, _ = picture.shape
        scale = min(width / picture_width, height / picture_height)
        # aspoň 1 pixel, okno může být při otevírání na chvíli menší než okraje
        shown_width = max(1, round(picture_width * scale))
        shown_height = max(1, round(picture_height * scale))
        # velikost měním přes OpenCV, protože wx je na to pomalé a na slabším počítači by se obraz sekal
        enlarged = cv2.resize(picture, (shown_width, shown_height))
        bitmap = wx.Bitmap.FromBuffer(shown_width, shown_height, enlarged)
        left = x + (width - shown_width) // 2
        top = y + (height - shown_height) // 2
        self.gc.DrawBitmap(bitmap, left, top, shown_width, shown_height)

    def draw_only_inside(self, x, y, width, height):
        self.gc.Clip(x, y, width, height)

    def draw_everywhere(self):
        self.gc.ResetClip()


class Canvas(wx.Control):
    """vlastní prvek: potomek přepíše draw a metody pro myš"""
    def __init__(self, parent, height=-1, background=None):
        super().__init__(parent, style=wx.BORDER_NONE)
        self.background = background or parent.GetBackgroundColour()
        self.mouse_over = False
        self.unfinished_turn = 0
        self.SetMinSize((-1, height))
        self.SetBackgroundStyle(wx.BG_STYLE_PAINT)  # pozadí kreslíme sami v on_paint
        self.Bind(wx.EVT_PAINT, self.on_paint)
        self.Bind(wx.EVT_SIZE, lambda event: self.redraw())
        self.Bind(wx.EVT_LEFT_DOWN, self.on_press)
        self.Bind(wx.EVT_LEFT_DCLICK, self.on_double_click)
        self.Bind(wx.EVT_MOTION, self.on_motion)
        self.Bind(wx.EVT_LEFT_UP, self.on_release)
        # když systém sebere prvku myš (capture), beru to jako puštění mimo prvek, proto -1
        self.Bind(wx.EVT_MOUSE_CAPTURE_LOST, lambda event: self.mouse_released(-1, -1))
        self.Bind(wx.EVT_MOUSEWHEEL, self.on_wheel)
        self.Bind(wx.EVT_ENTER_WINDOW, lambda event: self.set_mouse_over(True))
        self.Bind(wx.EVT_LEAVE_WINDOW, lambda event: self.set_mouse_over(False))

    # --- přepisují potomci ---

    def draw(self, pen, width, height):
        pass

    def mouse_pressed(self, x, y):
        pass

    def mouse_dragged(self, x, y):
        pass

    def mouse_moved(self, x, y):
        pass

    def mouse_released(self, x, y):
        pass

    def double_clicked(self, x, y):
        self.mouse_pressed(x, y)

    def wheel_turned(self, steps):
        pass

    def redraw(self):
        self.Refresh(eraseBackground=False)

    def set_mouse_over(self, mouse_over):
        self.mouse_over = mouse_over
        self.redraw()

    def on_paint(self, event):
        # na obrazovku jde až hotový obrázek z paměti, takže to nebliká
        dc = wx.AutoBufferedPaintDC(self)
        dc.SetBackground(wx.Brush(self.background))
        dc.Clear()
        self.draw(Pen(dc), *self.GetClientSize())

    def on_press(self, event):
        # capture: události myši chodí sem, i když při tažení vyjede z prvku ven
        self.CaptureMouse()
        self.mouse_pressed(event.GetX(), event.GetY())

    def on_double_click(self, event):
        self.CaptureMouse()
        self.double_clicked(event.GetX(), event.GetY())

    def on_motion(self, event):
        if self.HasCapture():
            self.mouse_dragged(event.GetX(), event.GetY())
        else:
            self.mouse_moved(event.GetX(), event.GetY())

    def on_release(self, event):
        if self.HasCapture():
            self.ReleaseMouse()
            self.mouse_released(event.GetX(), event.GetY())

    def on_wheel(self, event):
        # touchpad posílá spoustu malých otočení, sčítají se, dokud nedají celý krok
        turn = event.GetWheelRotation() / event.GetWheelDelta()
        if event.GetWheelAxis() == wx.MOUSE_WHEEL_HORIZONTAL:
            turn = -turn
        # teď je kladné otočení nahoru nebo doleva
        self.unfinished_turn += turn
        whole_steps = int(self.unfinished_turn)
        if whole_steps:
            self.unfinished_turn -= whole_steps
            self.wheel_turned(whole_steps)
