"""slidery a přepínače
tady je jejich popis, okno podle něj kreslí ovládání bloků, nástrojů i vrstev jedním kódem
"""

import math
from dataclasses import dataclass


@dataclass
class Param:
    label: str
    low: float
    high: float
    default: float
    unit: str = ""
    step: float = 0  # > 0 skáče po krocích, 0 = plynule
    logarithmic: bool = False  # pro frekvence a časy, malé hodnoty jdou nastavit jemněji
    choices: tuple = ()  # neprázdné = tlačítka, hodnota je index
    help: str = ""

    def position_of(self, value):
        """kde na slideru je hodnota: 0 = levý kraj, 1 = pravý"""
        # na logaritmické stupnici stejný posun násobí hodnotu stejným číslem
        if self.logarithmic:
            return math.log(value / self.low) / math.log(self.high / self.low)
        return (value - self.low) / (self.high - self.low)

    def value_at(self, position):
        if self.logarithmic:
            return self.low * (self.high / self.low) ** position
        return self.low + position * (self.high - self.low)

    def closest_allowed(self, value):
        if self.step:
            value = self.low + round((value - self.low) / self.step) * self.step
        return min(self.high, max(self.low, value))


def choice(label, choices, default=0, help=""):
    return Param(label, low=0, high=len(choices) - 1, default=default, step=1, choices=choices, help=help)


class Adjustable:
    PARAMS = []

    def __init__(self):
        self.settings = {param.label: param.default for param in self.PARAMS}

    def get(self, label):
        return self.settings[label]

    def set(self, label, value):
        self.settings[label] = value

    def load_settings(self, saved):
        for param in self.PARAMS:
            if param.label in saved:
                self.set(param.label, saved[param.label])
