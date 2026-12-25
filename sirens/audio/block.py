"""základ bloků, ze kterých se skládá zvuk"""

from sirens.audio.signals import smooth
from sirens.param import Adjustable


class Block(Adjustable):
    NAME = ""
    IS_SOURCE = True  # zdroj přidává zvuk, efekt upravuje to, co je nad ním

    def __init__(self, instrument):
        super().__init__()
        self.instrument = instrument
        self.enabled = True
        # signály pro pyo, v settings zůstávají obyčejná čísla
        self.sliders = {label: smooth(value) for label, value in self.settings.items()}

    def set(self, label, value):
        super().set(label, value)
        self.sliders[label].value = value

    def connect(self, sound_above):
        """vezme zvuk shora (None = nic) a vrátí zvuk pro blok pod sebou"""
        raise NotImplementedError

    def extra(self):
        return {}

    def load_extra(self, data):
        pass
