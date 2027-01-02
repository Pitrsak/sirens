"""efekty v racku"""

import math

from pyo import SVF, Clip, DataTable, Delay, Freeverb, Interp, Lookup, Mix, Sig, Sine

from sirens.audio.block import Block
from sirens.audio.signals import keep_forever, multiply, smooth
from sirens.param import Param, choice


class EffectBlock(Block):
    """upravuje zvuk shora, bez něj mlčí"""
    IS_SOURCE = False

    def connect(self, sound_above):
        if sound_above is None:
            return None
        return self.process(sound_above)

    def process(self, sound):
        raise NotImplementedError


class FilterBlock(EffectBlock):
    """rezonanční filtr, cutoff řídí obálka noty a LFO"""
    NAME = "Filter"
    HIGHEST_CUTOFF = 7350  # 44100 / 6, výš je SVF v pyo nestabilní
    PARAMS = [
        choice("Mode", ("Low-pass", "Band-pass", "High-pass"),
               help="Low-pass keeps the lows (darker), High-pass the highs (thinner), "
                    "Band-pass a band around the cutoff."),
        Param("Cutoff", low=20, high=HIGHEST_CUTOFF, default=1200, unit="Hz", logarithmic=True,
              help="Where the filter starts cutting."),
        Param("Resonance", low=1, high=10, default=1,
              help="Boost right at the cutoff: higher = sharper, whistling."),
        Param("Envelope", low=0, high=1, default=0,
              help="Each note opens the filter and lets it close again (pluck, wah)."),
        Param("Wobble", low=0, high=0.9, default=0,
              help="An LFO moving the cutoff up and down."),
        Param("Wobble rate", low=0.1, high=16, default=2, unit="Hz", logarithmic=True,
              help="How fast it wobbles."),
    ]

    def __init__(self, instrument):
        super().__init__(instrument)
        self.mode = smooth(self.pyo_mode())

    def pyo_mode(self):
        # SVF bere 0 = low-pass, 0.5 = band-pass, 1 = high-pass
        return self.get("Mode") / 2

    def set(self, label, value):
        super().set(label, value)
        self.mode.value = self.pyo_mode()

    def process(self, sound):
        # LFO kmitá kolem 1, cutoff se jím násobí
        wobble = Sine(freq=self.sliders["Wobble rate"], mul=self.sliders["Wobble"], add=1)
        cutoff = multiply(wobble, self.sliders["Cutoff"])
        envelope = self.instrument.envelope
        # len u pyo objektu vrací počet hlasů
        # dokud jsou hlasy oddělené, filtr se otvírá u každé noty zvlášť
        # za delayem nebo reverbem už jsou sečtené do jednoho
        voices_are_separate = len(sound) == len(envelope)
        if voices_are_separate:
            # obálka noty otevírá filtr, při Envelope 1 až na devítinásobek cutoffu
            opening = Sig(envelope, mul=multiply(self.sliders["Envelope"], 8), add=1)
            cutoff = multiply(cutoff, opening)
        safe_cutoff = Clip(cutoff, 20, self.HIGHEST_CUTOFF)
        # starší uložené písně a presety mají někdy Resonance pod 1, tam je filtr nestabilní
        safe_resonance = Clip(self.sliders["Resonance"], 1, 10)
        return SVF(sound, freq=safe_cutoff, q=safe_resonance, type=self.mode)


class ShaperBlock(EffectBlock):
    """tvarování vlny: vzorek x z -1..1 se nahradí hodnotou y = curve(x)

    křivka je předem spočítaná v tabulce, Lookup z ní za běhu jen čte
    """
    CURVE_SLIDER = ""
    CURVE_POINTS = 4096

    def __init__(self, instrument):
        super().__init__(instrument)
        self.table = keep_forever(DataTable(self.CURVE_POINTS))
        self.draw_curve()

    def set(self, label, value):
        super().set(label, value)
        if label == self.CURVE_SLIDER:
            self.draw_curve()

    def draw_curve(self):
        amount = self.get(self.CURVE_SLIDER)
        points = []
        for i in range(self.CURVE_POINTS):
            # index bodu přepočítaný na -1..1
            x = 2 * i / (self.CURVE_POINTS - 1) - 1
            points.append(self.curve(x, amount))
        self.table.replace(points)

    def curve(self, x, amount):
        raise NotImplementedError

    def process(self, sound):
        # Clip, protože tabulka pokrývá jen -1..1
        shaped = Lookup(self.table, index=Clip(sound, -1, 1))
        return Interp(sound, shaped, interp=self.sliders["Mix"])


class DistortionBlock(ShaperBlock):
    """zaoblí špičky vlny, tím přibudou vyšší harmonické"""
    NAME = "Distortion"
    CURVE_SLIDER = "Drive"
    PARAMS = [
        Param("Drive", low=1, high=50, default=5, logarithmic=True,
              help="How hard the wave is pushed into the curve: more drive, flatter tops, rougher sound."),
        Param("Mix", low=0, high=1, default=1, help="0 = original sound, 1 = fully distorted."),
    ]

    def curve(self, x, drive):
        # y = tanh(drive * x) / tanh(drive), díky dělení vyjde pro x = 1 zase y = 1
        return math.tanh(drive * x) / math.tanh(drive)


class BitcrushBlock(ShaperBlock):
    """méně bitů: vlna se zaokrouhlí na schody"""
    NAME = "Bitcrush"
    CURVE_SLIDER = "Bits"
    PARAMS = [
        Param("Bits", low=1, high=12, default=4, step=1,
              help="Fewer bits, fewer allowed levels (about 2 to the bits): more broken, digital sound."),
        Param("Mix", low=0, high=1, default=1, help="0 = original sound, 1 = fully crushed."),
    ]

    def curve(self, x, bits):
        # při b bitech je 2^b / 2 úrovní nad nulou, stejně tolik pod ní a k tomu nula
        levels_per_side = 2 ** bits / 2
        return round(x * levels_per_side) / levels_per_side


class DelayBlock(EffectBlock):
    NAME = "Delay"
    MAX_SECONDS = 2  # nejdelší zpoždění, tolik paměti si Delay vyhradí
    PARAMS = [
        Param("Time", low=0.02, high=MAX_SECONDS, default=0.25, unit="s", logarithmic=True,
              help="Time between echoes."),
        Param("Feedback", low=0, high=0.95, default=0.4,
              help="How much of each echo comes back again."),
        Param("Mix", low=0, high=1, default=0.4,
              help="How loud the echoes are next to the original."),
    ]

    def process(self, sound):
        # všechny hlasy sečtu do jednoho signálu, ozvěna pak stačí jedna
        original = Mix(sound, voices=1)
        echo = Delay(original, delay=self.sliders["Time"], feedback=self.sliders["Feedback"],
                     maxdelay=self.MAX_SECONDS)
        return Mix([original, multiply(echo, self.sliders["Mix"])], voices=1)


class ReverbBlock(EffectBlock):
    NAME = "Reverb"
    PARAMS = [
        Param("Size", low=0, high=1, default=0.8, help="Size of the room: bigger = longer tail."),
        Param("Damping", low=0, high=1, default=0.5,
              help="How quickly the high frequencies die out in the tail."),
        Param("Mix", low=0, high=1, default=0.3, help="0 = dry, 1 = only the reverb."),
    ]

    def process(self, sound):
        original = Mix(sound, voices=1)
        return Freeverb(original, size=self.sliders["Size"], damp=self.sliders["Damping"],
                        bal=self.sliders["Mix"])
