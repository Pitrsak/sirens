"""skládá výsledný obraz z vrstev, shora dolů podle seznamu"""

import cv2
import numpy as np

from sirens.stack import Stack
from sirens.visual.features import SoundFeatures
from sirens.visual.layers import HEIGHT, WIDTH, FeedbackLayer, GlowLayer


def black_picture():
    return np.zeros((HEIGHT, WIDTH, 3), dtype=np.float32)


class Painter(Stack):
    def __init__(self):
        super().__init__()
        self.sound = SoundFeatures()
        self.last_picture = black_picture()

    def render(self, analyzer, seconds_passed):
        self.sound.update(analyzer, seconds_passed)
        layers = [layer for layer in self.items if layer.enabled]
        has_feedback = any(isinstance(layer, FeedbackLayer) for layer in layers)

        # na minulý snímek se navazuje jen s Feedbackem, jinak se začíná od černé
        picture = self.last_picture if has_feedback else black_picture()
        glow = black_picture()
        for layer in layers:
            if isinstance(layer, GlowLayer):
                glow += layer.halo(picture, self.sound)
            else:
                picture = layer.apply(picture, self.sound)

        # záři přičtu jen k tomu, co se ukáže
        # kdyby byla i ve snímku schovaném na příště, hromadila by se, až by všechno zbělalo
        self.last_picture = np.clip(picture, 0, 1)
        # hodnoty obrazu vynásobí číslem 255, zaokrouhlí na celá čísla a co vyjde nad 255, ořízne na 255
        return cv2.convertScaleAbs(self.last_picture + glow, alpha=255)
