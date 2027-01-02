"""hraní na klávesnici počítače jako na piano"""

import wx

from sirens.notes import NOTES_IN_OCTAVE

# klávesa -> o kolik půltónů je nad nejnižším C
# Y i Z, protože česká klávesnice je má prohozené
KEY_NOTES = {"A": 0, "W": 1, "S": 2, "E": 3, "D": 4, "F": 5, "T": 6, "G": 7, "Y": 8, "Z": 8,
             "H": 9, "U": 10, "J": 11, "K": 12, "O": 13, "L": 14, "P": 15}


class KeyboardPlayer(wx.EventFilter):
    """jako EventFilter vidí klávesy dřív než kterýkoli prvek okna"""
    def __init__(self, engine, on_space):
        super().__init__()
        self.engine = engine
        self.on_space = on_space
        self.channel = 1
        self.octave = 4
        self.hold = False
        self.pressed_keys = {}  # držená klávesa -> výška noty
        self.sounding = set()
        wx.EvtHandler.AddFilter(self)

    def close(self):
        self.stop_all()
        wx.EvtHandler.RemoveFilter(self)

    def lowest_pitch(self):
        # MIDI číslo, 60 = C4
        return NOTES_IN_OCTAVE * (self.octave + 1)

    def start_note(self, pitch):
        self.engine.note_on(self.channel, pitch)
        self.sounding.add(pitch)

    def stop_note(self, pitch):
        self.engine.note_off(self.channel, pitch)
        self.sounding.discard(pitch)

    def stop_all(self):
        for pitch in list(self.sounding):
            self.stop_note(pitch)
        self.pressed_keys.clear()

    def press(self, pitch):
        if self.hold and pitch in self.sounding:
            self.stop_note(pitch)
        else:
            self.start_note(pitch)

    def release(self, pitch):
        if not self.hold:
            self.stop_note(pitch)

    def set_hold(self, hold):
        self.stop_all()
        self.hold = hold

    def set_channel(self, channel):
        self.stop_all()
        self.channel = channel

    def shift_octave(self, step):
        if not self.hold:
            self.stop_all()
        self.octave = min(7, max(1, self.octave + step))

    def window_lost_focus(self):
        # událost o puštění klávesy by už nepřišla
        if self.hold:
            self.pressed_keys.clear()
        else:
            self.stop_all()

    def FilterEvent(self, event):
        """wx sem posílá každou událost v aplikaci

        když vrátím Event_Processed, nikdo další už ji nedostane
        """
        is_key_down = event.GetEventType() == wx.wxEVT_KEY_DOWN
        is_key_up = event.GetEventType() == wx.wxEVT_KEY_UP
        if not (is_key_down or is_key_up):
            return self.Event_Skip
        code = event.GetKeyCode()
        key = chr(code) if code < 128 else ""
        is_typing_text = isinstance(event.GetEventObject(), wx.TextCtrl)
        if is_key_up:
            used = self.key_up(key)
        # v textovém políčku se píše a zkratky s Cmd nebo Ctrl patří systému
        elif is_typing_text or event.HasAnyModifiers():
            used = False
        else:
            used = self.key_down(key)
        return self.Event_Processed if used else self.Event_Skip

    def key_down(self, key):
        """vrací True, když klávesa něco udělala"""
        if key in self.pressed_keys:
            # držená klávesa posílá stisk pořád dokola
            return True
        if key in KEY_NOTES:
            pitch = self.lowest_pitch() + KEY_NOTES[key]
            self.pressed_keys[key] = pitch
            self.press(pitch)
        elif key == "X":
            self.shift_octave(-1)
        elif key == "C":
            self.shift_octave(+1)
        elif key == " ":
            # mezerník není nota, uložím ho jen, aby držený nepřepínal Play pořád dokola
            self.pressed_keys[key] = None
            self.on_space()
        else:
            return False
        return True

    def key_up(self, key):
        if key not in self.pressed_keys:
            return False
        pitch = self.pressed_keys.pop(key)
        if pitch is not None:
            self.release(pitch)
        return True
