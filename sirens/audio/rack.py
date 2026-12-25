"""bloky jednoho nástroje, zapojené shora dolů"""

from sirens.audio.effects import BitcrushBlock, DelayBlock, DistortionBlock, FilterBlock, ReverbBlock
from sirens.audio.sources import NoiseBlock, OscillatorBlock, PianoBlock, SamplerBlock
from sirens.stack import Stack

ALL_BLOCKS = [OscillatorBlock, PianoBlock, NoiseBlock, SamplerBlock,
              FilterBlock, DistortionBlock, BitcrushBlock, DelayBlock, ReverbBlock]


class Rack(Stack):
    def __init__(self, instrument):
        super().__init__()
        self.instrument = instrument

    def create(self, block_class):
        return block_class(self.instrument)

    def rebuild(self):
        sound = None
        for block in self.items:
            if block.enabled:
                sound = block.connect(sound)
        self.instrument.play(sound)

    def describe(self):
        text = ""
        for block in self.items:
            if block.enabled:
                if text and block.IS_SOURCE:
                    text += " + "
                elif text:
                    text += " → "
                text += block.NAME
        return text
