"""osciloskop a spektrum, DFT počítám sám (bez np.fft a pyo Spectrum)"""

import numpy as np
from pyo import NewTable, TableRec, TrigFunc

RECORDING_SAMPLES = 2048  # délka úseku, delší = jemnější frekvence, pomalejší odezva
SCOPE_SAMPLES = 512
SILENCE_DB = -90  # spodní hranice spektra
QUIET_DB = -60  # tohle a tišší beru jako ticho
FALL_DB = 2.5  # o kolik dB smí spektrum klesnout za jeden nový úsek
LOWEST_PEAK_BIN = 2  # nejnižší koše při hledání vrcholu vynechám (posun celé vlny od nuly)

BASS = (20, 250)  # pásma v Hz
MID = (250, 2000)
HIGH = (2000, 20000)


def to_db(amplitude):
    # 1e-9 hlídá log(0)
    return 20 * np.log10(np.maximum(amplitude, 1e-9))


def db_to_strength(db):
    """QUIET_DB a míň = 0, 0 dB = 1"""
    return np.clip((db - QUIET_DB) / -QUIET_DB, 0, 1)


class Analyzer:
    def __init__(self, sound, sample_rate):
        self.sample_rate = sample_rate
        # NewTable bere délku v sekundách, ne ve vzorcích
        self.table = NewTable(length=RECORDING_SAMPLES / sample_rate)
        # fadetime=0, chci vzorky bez zeslabení na krajích
        self.recorder = TableRec(sound, self.table, fadetime=0).play()
        self.recording_ready = False
        self.when_full = TrigFunc(self.recorder["trig"], self.mark_ready)

        # pyo sekundy zaokrouhlí na vzorky, tak se zeptám na skutečnou délku
        size = self.table.getSize()
        self.samples = np.zeros(size, dtype=np.float32)
        self.freqs = np.arange(size // 2) * sample_rate / size
        self.spectrum = np.full(size // 2, SILENCE_DB, dtype=np.float32)
        self.prepare_dft(size)

    def prepare_dft(self, size):
        """DFT podle přednášky

        X[k] = sum x[n] * w[n] * e^(-j * 2*pi * k * n / N)
        n je číslo vzorku, k číslo frekvence, N počet vzorků, j je imaginární jednotka
        reálná část je součet s cos, imaginární se sin, obě matice spočítám jednou předem
        """
        n = np.arange(size)
        # u reálného signálu je druhá polovina spektra zrcadlová
        k = np.arange(size // 2).reshape(-1, 1)
        angles = 2 * np.pi * k * n / size
        self.cos_waves = np.cos(angles).astype(np.float32)
        self.sin_waves = np.sin(angles).astype(np.float32)
        # Hannovo okno ztlumí kraje úseku, jinak spektrum prosakuje (leakage)
        self.window = (0.5 - 0.5 * np.cos(2 * np.pi * n / (size - 1))).astype(np.float32)

    # volá ho pyo ze zvukového vlákna, tak jen nastaví příznak
    def mark_ready(self):
        self.recording_ready = True

    def update(self):
        """True, když přibyl nový úsek"""
        if not self.recording_ready:
            return False
        self.recording_ready = False
        self.samples = np.array(self.table.getTable(), dtype=np.float32)
        # TableRec po zaplnění tabulky skončí, play() ho pustí znovu
        self.recorder.play()
        self.update_spectrum()
        return True

    def update_spectrum(self):
        new_spectrum = np.maximum(to_db(self.dft(self.samples)), SILENCE_DB)
        # nahoru skočí hned, dolů padá pomalu, jinak spektrum bliká
        self.spectrum = np.maximum(new_spectrum, self.spectrum - FALL_DB)

    def dft(self, samples):
        windowed = samples * self.window
        real = self.cos_waves @ windowed
        imaginary = -(self.sin_waves @ windowed)
        # dělení součtem okna vrátí amplitudu, krát 2 za zrcadlovou polovinu, kterou nepočítám
        return 2 * np.sqrt(real ** 2 + imaginary ** 2) / self.window.sum()

    def scope(self):
        """úsek začíná průchodem nulou nahoru (trigger), vlna na obrazovce pak stojí"""
        current = self.samples[:-SCOPE_SAMPLES]
        # following jsou stejné vzorky posunuté o jeden, hledám první dvojici pod nulou a nad ní
        following = self.samples[1:-SCOPE_SAMPLES + 1]
        goes_up_through_zero = (current < 0) & (following >= 0)
        start = np.argmax(goes_up_through_zero) + 1 if goes_up_through_zero.any() else 0
        return self.samples[start:start + SCOPE_SAMPLES]

    def peak_level_db(self):
        return float(to_db(np.abs(self.samples).max()))

    def peak_frequency(self):
        """nejsilnější frekvence v Hz, v tichu None"""
        strongest = LOWEST_PEAK_BIN + int(np.argmax(self.spectrum[LOWEST_PEAK_BIN:-1]))
        below, peak, above = self.spectrum[strongest - 1:strongest + 2]
        if peak < QUIET_DB:
            return None
        # vrchol bývá mezi koši, tak beru vrchol paraboly přes tři body
        curvature = below - 2 * peak + above
        shift = 0.5 * (below - above) / curvature if curvature else 0
        shift = max(-0.5, min(0.5, shift))
        # koš k odpovídá k * sample_rate / N
        return (strongest + shift) * self.sample_rate / len(self.samples)

    def band(self, low_hz, high_hz):
        """síla pásma 0..1 podle nejsilnějšího koše v něm"""
        inside = (self.freqs >= low_hz) & (self.freqs < high_hz)
        return float(db_to_strength(self.spectrum[inside].max()))
