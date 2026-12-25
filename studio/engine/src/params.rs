//! Names, ranges and defaults of all sliders. Labels match the song file format.

pub struct Param {
    pub label: &'static str,
    pub lo: f64,
    pub hi: f64,
    pub default: f64,
}

const fn p(label: &'static str, lo: f64, hi: f64, default: f64) -> Param {
    Param { label, lo, hi, default }
}

pub fn index_of(params: &[Param], label: &str) -> Option<usize> {
    params.iter().position(|p| p.label == label)
}

/// A value inside the range of the slider.
pub fn limit(p: &Param, value: f64) -> f64 {
    if value.is_finite() { value.clamp(p.lo, p.hi) } else { p.default }
}

/// The channel of a track in the mixer.
pub static MIX: [Param; 4] = [
    p("Volume", -48.0, 6.0, 0.0), // dB; the lowest value is silence
    p("Pan", -100.0, 100.0, 0.0),
    p("Duck", 0.0, 1.0, 0.7),
    p("Recover", 0.03, 1.5, 0.25),
];

pub static INSTRUMENT: [Param; 5] = [
    p("Attack", 0.001, 4.0, 0.01),
    p("Decay", 0.01, 4.0, 0.3),
    p("Sustain", 0.0, 1.0, 0.7),
    p("Release", 0.01, 8.0, 0.4),
    p("Volume", 0.0, 1.0, 0.8),
];

// The pitched sources all start with these four (see blocks::Pitch).
const OCTAVE: Param = p("Octave", -3.0, 3.0, 0.0);
const DETUNE: Param = p("Detune", -100.0, 100.0, 0.0);
const PITCH_DROP: Param = p("Pitch drop", 0.0, 48.0, 0.0);
const DROP_TIME: Param = p("Drop time", 0.01, 1.0, 0.06);
const LEVEL: Param = p("Level", 0.0, 1.0, 0.5);

pub static OSCILLATOR: [Param; 7] = [
    OCTAVE, DETUNE, PITCH_DROP, DROP_TIME, LEVEL,
    p("Wave", 0.0, 3.0, 1.0),
    p("Brightness", 0.0, 1.0, 1.0),
];
pub static SUPERSAW: [Param; 7] = [
    OCTAVE, DETUNE, PITCH_DROP, DROP_TIME, LEVEL,
    p("Spread", 0.0, 1.0, 0.5),
    p("Center", 0.0, 1.0, 0.7),
];
pub static FM: [Param; 7] = [
    OCTAVE, DETUNE, PITCH_DROP, DROP_TIME, LEVEL,
    p("Ratio", 0.25, 8.0, 2.0),
    p("Index", 0.0, 20.0, 4.0),
];
pub static ADDITIVE: [Param; 12] = [
    OCTAVE, DETUNE, PITCH_DROP, DROP_TIME, LEVEL,
    p("Harmonic 1", 0.0, 1.0, 1.0),
    p("Harmonic 2", 0.0, 1.0, 0.5),
    p("Harmonic 3", 0.0, 1.0, 0.333),
    p("Harmonic 4", 0.0, 1.0, 0.25),
    p("Harmonic 5", 0.0, 1.0, 0.2),
    p("Harmonic 6", 0.0, 1.0, 0.167),
    p("Harmonic 7", 0.0, 1.0, 0.143),
];
pub static NOISE: [Param; 1] = [LEVEL];
pub static SAMPLER: [Param; 2] = [p("Pitch", -24.0, 24.0, 0.0), LEVEL];
pub static FILTER: [Param; 6] = [
    p("Mode", 0.0, 2.0, 0.0),
    p("Cutoff", 20.0, 20000.0, 1200.0),
    // Below 1 this filter can blow up near its highest cutoff.
    p("Resonance", 1.0, 10.0, 1.0),
    p("Envelope", 0.0, 1.0, 0.0),
    p("Wobble", 0.0, 0.9, 0.0),
    p("Wobble rate", 0.1, 16.0, 2.0),
];
pub static DISTORTION: [Param; 2] = [p("Drive", 1.0, 50.0, 5.0), p("Mix", 0.0, 1.0, 1.0)];
pub static BITCRUSH: [Param; 2] = [p("Bits", 1.0, 12.0, 4.0), p("Mix", 0.0, 1.0, 1.0)];
pub static CHORUS: [Param; 2] = [p("Depth", 0.0, 5.0, 1.0), p("Mix", 0.0, 1.0, 0.5)];
pub static DELAY: [Param; 3] = [
    p("Time", 0.02, 2.0, 0.25),
    p("Feedback", 0.0, 0.95, 0.4),
    p("Mix", 0.0, 1.0, 0.4),
];
pub static REVERB: [Param; 3] = [
    p("Size", 0.0, 1.0, 0.8),
    p("Damping", 0.0, 1.0, 0.5),
    p("Mix", 0.0, 1.0, 0.3),
];
