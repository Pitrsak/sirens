"""jak měnit zvuk za hraní bez cvakání a bez pádu programu"""
import time

from pyo import InputFader, Mix, Sig, SigTo

SMOOTH_TIME = 0.03  # za kolik sekund dojede slider na novou hodnotu, skok by cvakl
FADE_TIME = 0.05  # délka prolnutí v sekundách
FORGET_AFTER = 1.0  # po kolika sekundách zahodit starý zvuk, s rezervou nad FADE_TIME
KEPT_TABLES = []


def smooth(value):
    return SigTo(value, time=SMOOTH_TIME, init=value)


def multiply(signal, by):
    # nepoužívám signal * by, protože pyo by si pak výsledek uložilo dovnitř proměnné signal
    # a po přestavbě racku by části starého zvuku běžely dál
    return Sig(signal, mul=by)


def keep_forever(table):
    # tabulku čte zvukové vlákno, kdyby ji Python uvolnil z paměti, program by spadl
    KEPT_TABLES.append(table)
    return table


class Crossfader:
    """vymění hrající zvuk s krátkým prolnutím, bez něj to cvakne"""
    def __init__(self):
        self.current_sound = Sig(0)
        self.output = InputFader(self.current_sound)
        self.old_sounds = []

    def play(self, sound):
        self.forget_old_sounds()
        self.old_sounds.append((time.monotonic(), self.current_sound))
        if sound is None:
            self.current_sound = Sig(0)
        else:
            self.current_sound = Mix(sound, voices=1)
        self.output.setInput(self.current_sound, fadetime=FADE_TIME)

    def forget_old_sounds(self):
        now = time.monotonic()
        had_old_sounds = len(self.old_sounds) > 0
        # starý zvuk si nechávám o něco déle, než trvá prolnutí
        self.old_sounds = [(replaced_at, sound) for replaced_at, sound in self.old_sounds
                           if now - replaced_at < FORGET_AFTER]
        if had_old_sounds and not self.old_sounds:
            # InputFader si po prolnutí nechává i předchozí zvuk a pyo ho pořád počítá
            # když InputFaderu nastavím ten současný ještě jednou, předchozí zahodí
            self.output.setInput(self.current_sound, fadetime=FADE_TIME)
