"""nástroj jedné stopy"""

from pyo import MidiAdsr, Notein

from sirens.audio.rack import Rack
from sirens.audio.signals import Crossfader, multiply, smooth
from sirens.param import Adjustable, Param

VOICES = 4  # kolik not zní najednou, každý hlas stojí výkon i v tichu


class Instrument(Adjustable):
    PARAMS = [
        Param("Attack", low=0.001, high=4, default=0.01, unit="s", logarithmic=True,
              help="How fast a note starts after the key is pressed."),
        Param("Decay", low=0.01, high=4, default=0.3, unit="s", logarithmic=True,
              help="How fast it then falls to the sustain level."),
        Param("Sustain", low=0, high=1, default=0.7,
              help="Level while the key is held (1 = full)."),
        Param("Release", low=0.01, high=8, default=0.4, unit="s", logarithmic=True,
              help="How long the note fades after the key is released."),
        Param("Volume", low=0, high=1, default=0.8,
              help="Loudness of this instrument."),
    ]

    def __init__(self, channel):
        super().__init__()
        self.channel = channel
        # scale=1 dává výšku rovnou v Hz, jeden signál na hlas
        notes = Notein(poly=VOICES, scale=1, channel=channel)
        self.frequency = notes["pitch"]
        self.key_pressed = notes["trigon"]  # impulz při stisku
        # velocity 0 spustí release, síla úhozu určuje, jak vysoko obálka vyjede
        self.envelope = MidiAdsr(notes["velocity"], attack=self.get("Attack"), decay=self.get("Decay"),
                                 sustain=self.get("Sustain"), release=self.get("Release"))
        self.volume = smooth(self.get("Volume"))
        self.crossfader = Crossfader()
        self.output = multiply(self.crossfader.output, self.volume)
        self.rack = Rack(self)

    def set(self, label, value):
        super().set(label, value)
        self.envelope.attack = self.get("Attack")
        self.envelope.decay = self.get("Decay")
        self.envelope.sustain = self.get("Sustain")
        self.envelope.release = self.get("Release")
        self.volume.value = self.get("Volume")

    def play(self, sound):
        self.crossfader.play(sound)

    def forget_old_sounds(self):
        self.crossfader.forget_old_sounds()
