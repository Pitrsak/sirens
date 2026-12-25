"""zdroje zvuku"""

import math
from functools import cache
from pathlib import Path

from pyo import LFO, DataTable, Max, Mix, NewTable, Noise, Sig, Sine, SndTable, TrigEnv

from sirens.audio.block import Block
from sirens.audio.signals import keep_forever, multiply, smooth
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
        # sčítám po hlasech, filtr pod tím pak může otvírat každou notu zvlášť
        return Mix([sound_above, self.sound], voices=len(self.sound))

    def fall_after_key_press(self, seconds):
        """po každém stisku projede jednou křivku z 1 do 0 za daný čas (TrigEnv)"""
        # interp=1 je v pyo bez interpolace, jinak křivka na konci skočí zpátky na 1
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
    # pyo LFO zvládne i slyšitelné tóny, čísla jeho tvarů jsou v pořadí WAVES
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


class PianoBlock(TunedSourceBlock):
    """aditivní syntéza ze sinusovek, alikvoty n = 1..8

    alikvoty jsou tišší sinusovky na skoro celých násobcích frekvence noty, dávají tónu barvu
    f_n = n * f * sqrt(1 + B * n^2), B je tuhost struny, ta posouvá vyšší alikvoty nahoru
    """
    NAME = "Piano"
    OVERTONES = range(1, 9)
    MAX_STIFFNESS = 0.001  # B při slideru Stiffness na 1
    PARAMS = [
        *TUNING_PARAMS,
        Param("Ring", low=0.2, high=10, default=3, unit="s", logarithmic=True,
              help="How long the string rings after it is struck."),
        Param("Brightness", low=0, high=1, default=0.5,
              help="How loud the higher overtones are: low = soft and round, high = bright and hard."),
        Param("Stiffness", low=0, high=1, default=0.3,
              help="Stretches the overtones slightly sharp like a real piano string. "
                   "0 = perfectly in tune overtones."),
        LEVEL,
    ]

    def __init__(self, instrument):
        super().__init__(instrument)
        self.strengths = {n: smooth(self.strength_of(n)) for n in self.OVERTONES}
        self.ratios = {n: smooth(self.ratio_of(n)) for n in self.OVERTONES}
        overtones = [self.make_overtone(n) for n in self.OVERTONES]
        # mul=0.5, součet alikvot by byl moc hlasitý
        self.sound = Mix(overtones, voices=len(instrument.frequency), mul=0.5)

    def make_overtone(self, n):
        # vyšší alikvoty doznívají rychleji, za Ring / n
        ringing = self.fall_after_key_press(multiply(self.sliders["Ring"], 1 / n))
        loudness = multiply(multiply(self.loudness(), self.strengths[n]), ringing)
        return Sine(freq=multiply(self.frequency, self.ratios[n]), mul=loudness)

    def strength_of(self, n):
        # první alikvota má sílu 1, každá další Brightness krát sílu předchozí
        return self.get("Brightness") ** (n - 1)

    def ratio_of(self, n):
        stiffness = self.get("Stiffness") * self.MAX_STIFFNESS
        return n * math.sqrt(1 + stiffness * n ** 2)

    def set(self, label, value):
        super().set(label, value)
        for n in self.OVERTONES:
            self.strengths[n].value = self.strength_of(n)
            self.ratios[n].value = self.ratio_of(n)


# cache: stejný soubor se načte jen jednou a tabulka nezmizí
@cache
def load_sound_file(path):
    return SndTable(path, chnl=0)


class SamplerBlock(SourceBlock):
    """po stisku klávesy přehraje celý soubor, puštění ani obálka na něj nemají vliv"""
    NAME = "Sampler"
    MIDDLE_C_HZ = 261.63  # na C4 hraje soubor původní rychlostí
    PARAMS = [
        Param("Pitch", low=-24, high=24, default=0, unit="st", step=1, help="Shift in semitones."),
        LEVEL,
    ]

    def __init__(self, instrument):
        super().__init__(instrument)
        self.path = ""
        self.pitch_shift = smooth(1)
        # než se vybere soubor, hraje prázdná tabulka
        self.sound = self.make_player(keep_forever(NewTable(0.1)))

    def make_player(self, table):
        # TrigEnv přečte tabulku jednou od začátku do konce za dur sekund, takže přehraje i soubor
        # vyšší nota = rychlejší přehrání, Max kvůli dělení nulou před první notou
        speed = Max(self.instrument.frequency, 1) / self.MIDDLE_C_HZ * self.pitch_shift
        return TrigEnv(self.instrument.key_pressed, table, dur=table.getDur() / speed,
                       mul=self.sliders["Level"])

    def set(self, label, value):
        super().set(label, value)
        self.pitch_shift.value = semitones_to_ratio(self.get("Pitch"))

    def load(self, path):
        # jiná tabulka = nový přehrávač a přepojit rack
        self.sound = self.make_player(load_sound_file(path))
        self.path = path
        self.instrument.rack.rebuild()

    def file_name(self):
        return Path(self.path).name

    def extra(self):
        return {"file": self.path}

    def load_extra(self, data):
        path = data.get("file")
        if path and Path(path).exists():
            self.load(path)
