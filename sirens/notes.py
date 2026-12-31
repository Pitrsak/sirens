"""česká jména not, třeba C4 nebo H3, a které klávesy jsou černé"""
NOTES_IN_OCTAVE = 12
# česky: H je anglické B, naše B je o půltón níž
NOTE_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "B", "H")
BLACK_KEYS = (1, 3, 6, 8, 10)  # půltóny od C


def note_name(pitch):
    # -1, aby MIDI 60 vyšlo jako C4
    octave = pitch // NOTES_IN_OCTAVE - 1
    return f"{NOTE_NAMES[pitch % NOTES_IN_OCTAVE]}{octave}"


def is_black_key(pitch):
    return pitch % NOTES_IN_OCTAVE in BLACK_KEYS
