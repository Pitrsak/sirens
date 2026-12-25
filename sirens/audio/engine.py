"""pyo server a výstup do reproduktorů"""

from pyo import Clip, Pan, Server

from sirens.audio.analyzer import Analyzer
from sirens.audio.signals import Crossfader, multiply, smooth

SAMPLE_RATE = 44100
BUFFER_SIZE = 512  # menší = menší zpoždění, víc práce pro procesor
ALL_MIDI_DEVICES = 99  # pyo: poslouchat všechny MIDI vstupy
MIDI_NOTE_ON = 0x90  # první bajt MIDI zprávy pro kanál 1
MIDI_NOTE_OFF = 0x80


class AudioEngine:
    def __init__(self):
        # duplex=0 bez mikrofonu
        self.server = Server(sr=SAMPLE_RATE, nchnls=2, buffersize=BUFFER_SIZE, duplex=0)
        self.server.setMidiInputDevice(ALL_MIDI_DEVICES)
        self.server.boot()
        self.server.start()

        # pyo objekty jdou vytvářet až po boot()
        self.mixer = Crossfader()
        self.volume = smooth(0.5)
        clipped = Clip(multiply(self.mixer.output, self.volume), min=-1, max=1)
        self.speakers = Pan(clipped, outs=2, pan=0.5).out()
        # před hlasitostí, ať je vlna vidět i potichu
        self.analyzer = Analyzer(self.mixer.output, SAMPLE_RATE)

    def play(self, sounds):
        self.mixer.play(sounds)

    def set_volume(self, volume):
        self.volume.value = volume

    def note_on(self, channel, pitch, velocity=100):
        # nota jde do pyo jako z MIDI klaviatury, nástroj tak má pro obojí jednu cestu
        self.server.addMidiEvent(MIDI_NOTE_ON + channel - 1, pitch, velocity)

    def note_off(self, channel, pitch):
        self.server.addMidiEvent(MIDI_NOTE_OFF + channel - 1, pitch, 0)

    def forget_old_sounds(self):
        self.mixer.forget_old_sounds()

    def close(self):
        self.server.stop()
        self.server.shutdown()
