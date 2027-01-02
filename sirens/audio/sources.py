"""zdroje zvuku"""

import math
from functools import cache

from pyo import LFO, DataTable, Mix, Noise, Sig, TrigEnv

from sirens.audio.block import Block
from sirens.audio.signals import multiply, smooth
from sirens.param import Param, choice

CENTS_IN_SEMITONE = 100
LEVEL = Param("Level", low=0, high=1, default=0.5, help="Loudness of this source.")
TUNING_PARAMS = [
    Param("Octave", low=-3, high=3, default=0, step=1, help="Shift the played notes by whole octaves."),
    Param("Detune", low=-100, high=100, default=0, unit="ct",
          help="Fine tuning in cents (100 cents = one semitone)."),
]


def semitones_to_ratio(semitones):
    """násobek frekvence 2^(půltóny / 12), 12 půltónů = dvojnásobek"""
    return 2 ** (semitones / 12)


@cache
def falling_curve():
    """klesající křivka e^(-6x) upravená, aby šla přesně z 1 do 0"""
    size = 512
    end = math.exp(-6)
    points = []
    for i in range(size):
        x = i / (size - 1)
        points.append((math.exp(-6 * x) - end) / (1 - end))
    return DataTable(size, init=points)


class SourceBlock(Block):
    def loudness(self):
        return multiply(self.instrument.envelope, self.sliders["Level"])

    def connect(self, sound_above):
        if sound_above is None:
            return self.sound
        # zdroje sčítám po hlasech (hlas = jedna znějící nota)
        # filtr pod nimi se pak může otvírat u každé noty zvlášť
        return Mix([sound_above, self.sound], voices=len(self.sound))

    def fall_after_key_press(self, seconds):
        """po každém stisku projede jednou křivku z 1 do 0 za daný čas (TrigEnv)"""
        # interp=1 v pyo vypíná interpolaci (dopočítávání hodnot mezi body)
        # se zapnutou interpolací by křivka na konci skočila zpátky na 1
        return TrigEnv(self.instrument.key_pressed, falling_curve(), dur=seconds, interp=1)


class TunedSourceBlock(SourceBlock):
    def __init__(self, instrument):
        super().__init__(instrument)
        self.tuning = smooth(self.tuning_ratio())
        self.frequency = multiply(instrument.frequency, self.tuning)

    def tuning_ratio(self):
        semitones = 12 * self.get("Octave") + self.get("Detune") / CENTS_IN_SEMITONE
        return semitones_to_ratio(semitones)

    def set(self, label, value):
        super().set(label, value)
        self.tuning.value = self.tuning_ratio()


class OscillatorBlock(TunedSourceBlock):
    NAME = "Oscillator"
    WAVES = ("Sine", "Saw", "Square", "Triangle")
    # LFO z pyo zvládne i slyšitelné tóny
    # čísla, kterými se v něm vybírá tvar vlny, jsou tu ve stejném pořadí jako WAVES
    PYO_WAVE_NUMBERS = (7, 0, 2, 3)  # 7 je sinus, čistý jen při Brightness 0
    PARAMS = [
        choice("Wave", WAVES, default=1,
               help="Sine is soft (pure at Brightness 0), Saw bright and buzzy, Square hollow, "
                    "Triangle in between."),
        *TUNING_PARAMS,
        Param("Pitch drop", low=0, high=48, default=0, unit="st", step=1,
              help="Each note starts this many semitones higher and quickly falls to its pitch. "
                   "Kick drums, toms, lasers."),
        Param("Drop time", low=0.01, high=1, default=0.06, unit="s", logarithmic=True,
              help="How fast the pitch falls back to the note."),
        Param("Brightness", low=0, high=1, default=1,
              help="How sharp the wave is: lower = rounder, softer sound."),
        LEVEL,
    ]

    def __init__(self, instrument):
        super().__init__(instrument)
        self.drop_size = smooth(self.drop_as_ratio())
        falling = self.fall_after_key_press(self.sliders["Drop time"])
        # frekvence krát (1 + drop_size * křivka), na konci zbude nota
        pitch_bend = Sig(falling, mul=self.drop_size, add=1)
        self.sound = LFO(freq=multiply(self.frequency, pitch_bend), sharp=self.sliders["Brightness"],
                         type=self.wave_number(), mul=self.loudness())

    def drop_as_ratio(self):
        # -1, protože se to přičítá k 1
        return semitones_to_ratio(self.get("Pitch drop")) - 1

    def wave_number(self):
        return self.PYO_WAVE_NUMBERS[round(self.get("Wave"))]

    def set(self, label, value):
        super().set(label, value)
        self.drop_size.value = self.drop_as_ratio()
        if label == "Wave":
            # type v pyo není signál, přepíná se přímo
            self.sound.type = self.wave_number()


class NoiseBlock(SourceBlock):
    NAME = "Noise"
    PARAMS = [LEVEL]

    def __init__(self, instrument):
        super().__init__(instrument)
        self.sound = Noise(mul=self.loudness())
