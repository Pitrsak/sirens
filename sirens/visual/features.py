"""hodnoty ze zvuku pro obraz, jednou za snímek"""

import numpy as np

from sirens.audio.analyzer import BASS, HIGH, MID, db_to_strength

SPECTRUM_POINTS = 96
# basa zní v nízkém pásmu pořád, kopák ale začíná výš a sjede dolů, takže jeho
# začátek je dobře vidět tady
KICK_ATTACK = (100, 300)  # Hz
BEAT_JUMP = 0.08  # jak velký skok je úder, menší = citlivější, ale chytá i šum
MIN_BEAT_GAP = 0.18  # s, jinak jeden úder blikne víckrát
BEAT_FADE = 0.85  # kolik z beat zůstane do dalšího snímku


class SoundFeatures:
    """level, bass, mid, high, beat a spectrum jsou v rozsahu 0..1"""
    def __init__(self):
        self.time = 0
        self.level = 0
        self.bass = 0
        self.mid = 0
        self.high = 0
        self.beat = 0
        self.spectrum = np.zeros(SPECTRUM_POINTS)
        # logaritmicky, každá oktáva má stejně bodů
        self.freqs = np.geomspace(40, 12000, SPECTRUM_POINTS)
        self.last_kick = 0
        self.last_beat_time = -1  # -1 dovolí úder hned po startu

    def update(self, analyzer, seconds_passed):
        self.time += seconds_passed
        self.level = float(db_to_strength(analyzer.peak_level_db()))
        self.bass = analyzer.band(*BASS)
        self.mid = analyzer.band(*MID)
        self.high = analyzer.band(*HIGH)
        # ke každé frekvenci najde první koš analyzátoru, který má stejnou nebo vyšší
        bins = np.searchsorted(analyzer.freqs, self.freqs)
        self.spectrum = db_to_strength(analyzer.spectrum[bins])
        self.detect_beat(analyzer.band(*KICK_ATTACK))

    def detect_beat(self, kick):
        """úder je náhlý skok oproti minulému snímku, ne jen hlasitý zvuk"""
        jumped = kick - self.last_kick > BEAT_JUMP
        waited_enough = self.time - self.last_beat_time > MIN_BEAT_GAP
        if jumped and waited_enough:
            self.beat = 1
            self.last_beat_time = self.time
        else:
            self.beat *= BEAT_FADE
        self.last_kick = kick
