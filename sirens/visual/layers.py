"""vrstvy obrazu, obraz je pole HEIGHT x WIDTH x 3 (RGB) v rozsahu 0..1"""

import colorsys
import math
import random
from dataclasses import dataclass

import cv2
import numpy as np

from sirens.param import Adjustable, Param, choice

WIDTH = 640
HEIGHT = 360
CENTER = (WIDTH / 2, HEIGHT / 2)
REACT_TO = ("None", "Level", "Bass", "Mid", "High", "Beat")


def reaction_params(react_to):
    return [
        choice("React to", REACT_TO, default=REACT_TO.index(react_to),
               help="Which part of the sound drives this layer."),
        Param("Reaction", low=0, high=2, default=1, help="How strongly it reacts."),
    ]


def color_params(hue):
    return [
        Param("Color", low=0, high=360, default=hue, unit="deg",
              help="Hue on the colour wheel (0 red, 120 green, 240 blue)."),
        Param("Brightness", low=0, high=1, default=0.9),
    ]


def black_drawing():
    """OpenCV umí vyhlazené čáry jen v 8bitovém obrázku (0..255), proto se tvary kreslí zvlášť"""
    return np.zeros((HEIGHT, WIDTH, 3), dtype=np.uint8)


def add_light(picture, drawing):
    """kresba se k obrazu přičte, barvy se tak sčítají jako světla"""
    return picture + drawing.astype(np.float32) / 255


class Layer(Adjustable):
    """jedna vrstva obrazu, apply dostane obraz a vrátí upravený"""
    NAME = ""
    IS_SOURCE = True

    def __init__(self):
        super().__init__()
        self.enabled = True

    def apply(self, picture, sound):
        raise NotImplementedError

    def reacts(self):
        return self.get("React to") > 0

    def reaction(self, sound):
        """vybraná složka zvuku (0..1) krát Reaction (0..2)"""
        strengths = {
            "None": 0,
            "Level": sound.level,
            "Bass": sound.bass,
            "Mid": sound.mid,
            "High": sound.high,
            "Beat": sound.beat,
        }
        react_to = REACT_TO[round(self.get("React to"))]
        return strengths[react_to] * self.get("Reaction")

    def color(self):
        saturation = 0.7  # napevno, plná sytost je moc křiklavá
        red, green, blue = colorsys.hsv_to_rgb(self.get("Color") / 360, saturation, self.get("Brightness"))
        return red * 255, green * 255, blue * 255


class RingLayer(Layer):
    """uzavřená křivka kolem středu, její okraj se vlní podle spektra"""
    NAME = "Ring"
    PARAMS = [
        *reaction_params("Bass"),
        Param("Size", low=0.05, high=0.5, default=0.2, help="Radius as a part of the picture height."),
        Param("Spectrum", low=0, high=1, default=0.5, help="How much the outline follows the spectrum."),
        *color_params(hue=200),
        Param("Line", low=1, high=8, default=2, unit="px", step=1),
    ]

    def apply(self, picture, sound):
        # za spektrum přidám to samé pozpátku, kruh je pak souměrný a konec navazuje na začátek
        outline = np.concatenate([sound.spectrum, sound.spectrum[::-1]])
        # zvuk kruh nafoukne, při Reaction 1 nejvíc o polovinu
        size = self.get("Size") * (1 + 0.5 * self.reaction(sound))
        radius = HEIGHT * (size + 0.25 * self.get("Spectrum") * outline)
        # -pi/2 = začíná se nahoře, v obrázku roste y dolů
        angles = np.linspace(0, 2 * np.pi, len(outline), endpoint=False) - np.pi / 2
        x = WIDTH / 2 + radius * np.cos(angles)
        y = HEIGHT / 2 + radius * np.sin(angles)

        points = np.stack([x, y], axis=1).astype(np.int32)
        drawing = black_drawing()
        cv2.polylines(drawing, [points], isClosed=True, color=self.color(),
                      thickness=round(self.get("Line")), lineType=cv2.LINE_AA)
        return add_light(picture, drawing)


@dataclass
class Particle:
    """jedna částice: poloha v px, posun za snímek a jas 1 -> 0"""
    x: float
    y: float
    speed_x: float
    speed_y: float
    brightness: float = 1

    def move(self):
        self.x += self.speed_x
        self.y += self.speed_y


class ParticlesLayer(Layer):
    NAME = "Particles"
    MAX_PARTICLES = 800
    PARAMS = [
        *reaction_params("Beat"),
        Param("Amount", low=0, high=1, default=0.5, help="How many particles are born."),
        Param("Speed", low=0.5, high=10, default=3, unit="px", help="How fast they fly (pixels per frame)."),
        Param("Size", low=1, high=8, default=2, unit="px", step=1),
        Param("Life", low=0.8, high=0.99, default=0.95, help="How slowly they fade out."),
        *color_params(hue=30),
    ]

    def __init__(self):
        super().__init__()
        self.particles = []

    def apply(self, picture, sound):
        for _ in range(self.how_many_new(sound)):
            self.particles.append(self.new_particle())
        for particle in self.particles:
            particle.move()
            particle.brightness *= self.get("Life")
        # pod 0.05 už částice není vidět
        self.particles = [particle for particle in self.particles if particle.brightness > 0.05]
        return add_light(picture, self.draw_particles())

    def how_many_new(self, sound):
        # bez reakce (None) tečou částice stálým proudem
        strength = self.reaction(sound) if self.reacts() else 0.5
        # 40 = nové částice za snímek při Amount i síle 1
        wanted = int(40 * self.get("Amount") * strength)
        free_places = self.MAX_PARTICLES - len(self.particles)
        return min(wanted, free_places)

    def new_particle(self):
        angle = random.uniform(0, 2 * math.pi)
        speed = random.uniform(0.3, 1) * self.get("Speed")
        return Particle(*CENTER, speed_x=speed * math.cos(angle), speed_y=speed * math.sin(angle))

    def draw_particles(self):
        drawing = black_drawing()
        red, green, blue = self.color()
        radius = round(self.get("Size"))
        for particle in self.particles:
            brightness = particle.brightness
            cv2.circle(drawing, (int(particle.x), int(particle.y)), radius,
                       color=(red * brightness, green * brightness, blue * brightness),
                       thickness=cv2.FILLED, lineType=cv2.LINE_AA)
        return drawing


class FeedbackLayer(Layer):
    """ozvěna obrazu: dosavadní obraz pootočí, zvětší nebo zmenší a ztmaví

    při zapnutém Feedbacku se nezačíná od černé, ale od minulého snímku, proto zůstávají stopy
    každým snímkem ho Feedback trochu ztmaví, takže stopy postupně mizí
    """
    NAME = "Feedback"
    IS_SOURCE = False
    PARAMS = [
        Param("Fade", low=0.5, high=0.99, default=0.9,
              help="How long old frames stay (higher = longer trails)."),
        Param("Zoom", low=0.9, high=1.1, default=1.02,
              help="Above 1 old shapes fly outwards, below 1 inwards."),
        Param("Spin", low=-5, high=5, default=0.5, unit="deg", help="Turn of the old frame every frame."),
        *reaction_params("None"),
    ]

    def apply(self, picture, sound):
        # na zvuk tu reaguje jenom přiblížení
        # číslo 0.05 tu reakci zeslabuje
        zoom = self.get("Zoom") + 0.05 * self.reaction(sound)
        spin_and_zoom = cv2.getRotationMatrix2D(CENTER, self.get("Spin"), zoom)
        return cv2.warpAffine(picture, spin_and_zoom, (WIDTH, HEIGHT)) * self.get("Fade")


class MirrorLayer(Layer):
    NAME = "Mirror"
    IS_SOURCE = False
    MODES = ("Left-right", "Top-bottom", "Both")
    PARAMS = [choice("Mode", MODES)]

    def apply(self, picture, sound):
        mode = self.MODES[round(self.get("Mode"))]
        picture = picture.copy()
        if mode in ("Left-right", "Both"):
            left_half = picture[:, :WIDTH // 2]
            picture[:, WIDTH // 2:] = left_half[:, ::-1]
        if mode in ("Top-bottom", "Both"):
            top_half = picture[:HEIGHT // 2]
            picture[HEIGHT // 2:] = top_half[::-1]
        return picture


class GlowLayer(Layer):
    """rozmazaná záře kolem světlých míst, painter ji přičte až k hotovému obrazu"""
    NAME = "Glow"
    IS_SOURCE = False
    PARAMS = [
        Param("Amount", low=0, high=2, default=0.8, help="Strength of the halo."),
        Param("Radius", low=1, high=30, default=10, unit="px", help="How far the halo reaches."),
        *reaction_params("None"),
    ]

    def halo(self, picture, sound):
        return self.blur(picture) * self.get("Amount") * (1 + self.reaction(sound))

    def blur(self, picture):
        # velké rozmazání na 4x menším obrázku je mnohem rychlejší a vypadá skoro stejně
        radius = self.get("Radius")
        if radius < 4:
            return cv2.GaussianBlur(picture, (0, 0), radius)
        small = cv2.resize(picture, (WIDTH // 4, HEIGHT // 4), interpolation=cv2.INTER_AREA)
        small = cv2.GaussianBlur(small, (0, 0), radius / 4)
        return cv2.resize(small, (WIDTH, HEIGHT))


class WarpLayer(Layer):
    """vlnění: každý pixel se posune podle sinusovky"""
    NAME = "Warp"
    IS_SOURCE = False
    PARAMS = [
        Param("Amount", low=0, high=40, default=10, unit="px", help="How far pixels are moved."),
        Param("Waves", low=1, high=10, default=3, help="How many waves fit across the picture."),
        Param("Speed", low=0, high=5, default=1, help="How fast the waves move."),
        *reaction_params("Bass"),
    ]

    def __init__(self):
        super().__init__()
        # posun do stran závisí jen na řádku a posun nahoru nebo dolů jen na sloupci
        # sinus tak stačí spočítat jednou pro každý řádek a jednou pro každý sloupec
        # na celý obraz to pak rozšíří numpy (broadcasting)
        self.columns = np.arange(WIDTH, dtype=np.float32).reshape(1, WIDTH)
        self.rows = np.arange(HEIGHT, dtype=np.float32).reshape(HEIGHT, 1)

    def apply(self, picture, sound):
        amount = self.get("Amount") * (1 + self.reaction(sound))
        wave_angle = 2 * np.pi * self.get("Waves")
        time = sound.time * self.get("Speed")
        # posun nahoru a dolů kmitá 1,3krát rychleji než posun do stran
        # při stejné rychlosti by se pohyb brzy viditelně opakoval
        moved_columns = self.columns + amount * np.sin(wave_angle * self.rows / HEIGHT + time)
        moved_rows = self.rows + amount * np.sin(wave_angle * self.columns / WIDTH + 1.3 * time)
        # remap vezme každý pixel z posunutého místa
        # za okrajem obraz zrcadlí, jinak by tam byly černé díry
        return cv2.remap(picture, moved_columns.astype(np.float32), moved_rows.astype(np.float32),
                         cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)


ALL_LAYERS = [RingLayer, ParticlesLayer, FeedbackLayer, MirrorLayer, GlowLayer, WarpLayer]
