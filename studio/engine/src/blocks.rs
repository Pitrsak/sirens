//! The blocks an instrument is built from. Sound flows through them top to bottom:
//! a source adds its sound to the flow, an effect processes everything above it.
//!
//! The flow has one lane per note until a Chorus, Delay or Reverb mixes all notes into
//! one. Silent lanes are marked as not live and cost nothing: a source sleeps when its
//! note has faded, an effect once its tail has died out.

use crate::dsp::{wrap, Chorus, Freeverb, Line, Smooth, Svf, SvfGains, Tables, TABLES};
use crate::params::{self, Param};
use crate::{Buf, CHUNK, VOICES};
use std::sync::Arc;

const SMOOTH: f64 = 0.03; // how long a slider takes to reach a new value (s)
const SILENCE: f64 = 1e-6; // -120 dB
const DROP_POINTS: usize = 512;
const ROOT_HZ: f64 = 261.63; // C4: the note on which a sampler plays the original pitch
const FILTER_MAX_HZ: f64 = 7350.0; // the filter is only stable up to a sixth of the sample rate

/// What the notes of an instrument are doing during one chunk.
pub struct Notes {
    pub voices: usize,
    pub pitch: [f64; VOICES],     // Hz
    pub pressed: [bool; VOICES],  // a note starts on the first sample of this chunk
    pub active: [bool; VOICES],   // the envelope is not silent
    pub envelope: [Buf; VOICES],
}

#[derive(Clone, Copy, PartialEq)]
pub enum Width {
    Empty,
    PerNote,
    Mixed,
}

pub struct Flow {
    pub width: Width,
    pub live: [bool; VOICES],
    pub lane: [Buf; VOICES],
}

impl Flow {
    pub fn new() -> Self {
        Flow { width: Width::Empty, live: [false; VOICES], lane: [[0.0; CHUNK]; VOICES] }
    }

    pub fn clear(&mut self) {
        self.width = Width::Empty;
        self.live = [false; VOICES];
    }

    fn add(&mut self, v: usize, sound: &[f64]) {
        let lane = &mut self.lane[v][..sound.len()];
        if self.live[v] {
            lane.iter_mut().zip(sound).for_each(|(a, b)| *a += b);
        } else {
            lane.copy_from_slice(sound);
            self.live[v] = true;
        }
    }

    /// Sums all lanes into lane 0.
    pub fn mix_down(&mut self, n: usize) {
        self.width = Width::Mixed;
        let (first, rest) = self.lane.split_at_mut(1);
        if !self.live[0] {
            first[0][..n].fill(0.0);
        }
        for (v, lane) in rest.iter().enumerate() {
            if self.live[v + 1] {
                first[0][..n].iter_mut().zip(lane).for_each(|(a, b)| *a += b);
                self.live[0] = true;
                self.live[v + 1] = false;
            }
        }
    }
}

/// Decides when an effect with a tail (echo, ringing) may stop computing.
#[derive(Clone)]
struct Tail {
    asleep: bool,
    quiet: usize,
    hold: usize, // this many silent samples in a row mean nothing more will come
}

impl Tail {
    fn new(hold: usize) -> Self {
        Tail { asleep: true, quiet: 0, hold }
    }

    /// Whether there is anything to compute.
    fn wake(&mut self, input: bool) -> bool {
        self.asleep &= !input;
        !self.asleep
    }

    /// Call after computing; true when the effect just fell asleep.
    fn settle(&mut self, input: bool, output: &[f64]) -> bool {
        if input || output.iter().any(|v| v.abs() > SILENCE) {
            self.quiet = 0;
        } else {
            self.quiet += output.len();
            self.asleep = self.quiet >= self.hold;
        }
        self.asleep
    }
}

/// A falling start of a note (Pitch drop), one per voice.
#[derive(Clone, Copy, Default)]
struct Drop {
    at: f64,
    step: f64, // 0 = not running
}

/// Sliders shared by all pitched sources: the first five parameters.
struct Pitch {
    ratio: Smooth,
    amount: Smooth,
    drops: [Drop; VOICES],
    curve: [f64; DROP_POINTS],
}

const OCTAVE: usize = 0;
const DETUNE: usize = 1;
const PITCH_DROP: usize = 2;
const DROP_TIME: usize = 3;
const LEVEL: usize = 4;

impl Pitch {
    fn new(sr: f64) -> Self {
        // from 1 quickly down to exactly 0
        let end = (-6.0f64).exp();
        let curve = std::array::from_fn(|i| {
            ((-6.0 * i as f64 / (DROP_POINTS - 1) as f64).exp() - end) / (1.0 - end)
        });
        Pitch {
            ratio: Smooth::new(1.0, SMOOTH, sr),
            amount: Smooth::new(0.0, SMOOTH, sr),
            drops: [Drop::default(); VOICES],
            curve,
        }
    }

    fn targets(values: &[Smooth]) -> (f64, f64) {
        let v = |i: usize| values[i].target();
        (
            2f64.powf(v(OCTAVE).round() + v(DETUNE) / 1200.0),
            2f64.powf(v(PITCH_DROP).round() / 12.0) - 1.0,
        )
    }

    /// Frequency of voice `v` for each sample. False when the voice can sleep.
    fn fill(&mut self, v: usize, notes: &Notes, common: &Common, sr: f64, out: &mut [f64]) -> bool {
        let drop = &mut self.drops[v];
        if notes.pressed[v] {
            *drop = Drop { at: 0.0, step: DROP_POINTS as f64 / (common.drop_time[0] * sr) };
        }
        let pitch = notes.pitch[v];
        if drop.step == 0.0 {
            for (f, r) in out.iter_mut().zip(&common.ratio) {
                *f = pitch * r;
            }
            return notes.active[v];
        }
        for (i, f) in out.iter_mut().enumerate() {
            let fall = self.curve.get(drop.at as usize).copied().unwrap_or(0.0);
            *f = pitch * common.ratio[i] * (1.0 + fall * common.amount[i]);
            drop.at += drop.step;
        }
        if drop.at >= DROP_POINTS as f64 {
            drop.step = 0.0;
        }
        true
    }
}

/// Slider curves of a pitched source during one chunk, the same for all voices.
struct Common {
    ratio: Buf,
    amount: Buf,
    drop_time: Buf,
    level: Buf,
}

pub struct Sample {
    pub data: Vec<f32>,
    pub rate: f64,
}

/// What makes each kind of block different.
enum Kind {
    Oscillator { phase: [f64; VOICES], twist: [f64; VOICES] },
    Supersaw { phase: [[f64; 7]; VOICES], filter: [[f64; 4]; VOICES] },
    Fm { carrier: [f64; VOICES], modulator: [f64; VOICES] },
    Additive { phase: [f64; VOICES] },
    Noise { seed: u32 },
    Sampler { sample: Option<Arc<Sample>>, at: [f64; VOICES], step: [f64; VOICES], shift: Smooth },
    Filter { lanes: Vec<(Svf, Tail)>, wobble: f64, mode: Smooth },
    Distortion,
    Bitcrush,
    Chorus { chorus: Chorus, tail: Tail },
    Delay { line: Line, tail: Tail },
    Reverb { reverb: Box<Freeverb>, tail: Tail },
}

pub struct Block {
    pub id: u32,
    pub enabled: bool,
    pub params: &'static [Param],
    values: Vec<Smooth>,
    curves: Vec<Buf>, // the sliders during the current chunk
    pitch: Option<Pitch>,
    kind: Kind,
    sr: f64,
}

impl Block {
    /// A block by its name in the song file, with default settings.
    pub fn new(id: u32, name: &str, sr: f64) -> Option<Block> {
        let ms = |t: f64| (t * sr / 1000.0) as usize;
        let mut pitched = false;
        let (params, kind): (&'static [Param], Kind) = match name {
            "Oscillator" => {
                pitched = true;
                (&params::OSCILLATOR, Kind::Oscillator { phase: [0.0; VOICES], twist: [0.0; VOICES] })
            }
            "Supersaw" => {
                pitched = true;
                // spread out start positions, so the first note is not one loud spike
                let phase = [[-0.75, -0.5, -0.25, 0.0, 0.25, 0.5, 0.75]; VOICES];
                (&params::SUPERSAW, Kind::Supersaw { phase, filter: [[0.0; 4]; VOICES] })
            }
            "FM" => {
                pitched = true;
                (&params::FM, Kind::Fm { carrier: [0.0; VOICES], modulator: [0.0; VOICES] })
            }
            "Additive" => {
                pitched = true;
                (&params::ADDITIVE, Kind::Additive { phase: [0.0; VOICES] })
            }
            "Noise" => (&params::NOISE, Kind::Noise { seed: 0x9E37_79B9 }),
            "Sampler" => (
                &params::SAMPLER,
                Kind::Sampler {
                    sample: None,
                    at: [0.0; VOICES],
                    step: [0.0; VOICES],
                    shift: Smooth::new(1.0, SMOOTH, sr),
                },
            ),
            "Filter" => (
                &params::FILTER,
                Kind::Filter {
                    lanes: vec![(Svf::default(), Tail::new(ms(50.0))); VOICES],
                    wobble: 0.0,
                    mode: Smooth::new(0.0, SMOOTH, sr),
                },
            ),
            "Distortion" => (&params::DISTORTION, Kind::Distortion),
            "Bitcrush" => (&params::BITCRUSH, Kind::Bitcrush),
            "Chorus" => {
                (&params::CHORUS, Kind::Chorus { chorus: Chorus::new(sr), tail: Tail::new(ms(60.0)) })
            }
            "Delay" => (
                &params::DELAY,
                Kind::Delay { line: Line::new(ms(2000.0) + 1), tail: Tail::new(ms(2100.0)) },
            ),
            "Reverb" => (
                &params::REVERB,
                Kind::Reverb { reverb: Box::new(Freeverb::new(sr)), tail: Tail::new(ms(100.0)) },
            ),
            _ => return None,
        };
        let mut block = Block {
            id,
            enabled: true,
            params,
            values: params.iter().map(|p| Smooth::new(p.default, SMOOTH, sr)).collect(),
            curves: vec![[0.0; CHUNK]; params.len()],
            pitch: pitched.then(|| Pitch::new(sr)),
            kind,
            sr,
        };
        block.derive(true);
        Some(block)
    }

    /// Moves a slider. `now` skips the glide (when loading a song).
    pub fn set(&mut self, index: usize, value: f64, now: bool) {
        let Some(p) = self.params.get(index) else { return };
        let value = if value.is_finite() { value.clamp(p.lo, p.hi) } else { p.default };
        if now {
            self.values[index].snap(value);
        } else {
            self.values[index].set(value);
        }
        self.derive(now);
    }

    pub fn set_sample(&mut self, new: Arc<Sample>) {
        if let Kind::Sampler { sample, step, .. } = &mut self.kind {
            *sample = Some(new);
            *step = [0.0; VOICES];
        }
    }

    pub fn sample(&self) -> Option<Arc<Sample>> {
        match &self.kind {
            Kind::Sampler { sample, .. } => sample.clone(),
            _ => None,
        }
    }

    /// Values computed from sliders that glide on their own.
    fn derive(&mut self, now: bool) {
        let apply = |s: &mut Smooth, v: f64| if now { s.snap(v) } else { s.set(v) };
        if let Some(pitch) = &mut self.pitch {
            let (ratio, amount) = Pitch::targets(&self.values);
            apply(&mut pitch.ratio, ratio);
            apply(&mut pitch.amount, amount);
        }
        match &mut self.kind {
            Kind::Filter { mode, .. } => apply(mode, self.values[0].target().round() / 2.0),
            Kind::Sampler { shift, .. } => {
                apply(shift, 2f64.powf(self.values[0].target().round() / 12.0))
            }
            _ => {}
        }
    }

    pub fn process(&mut self, notes: &Notes, flow: &mut Flow, n: usize) {
        for (value, curve) in self.values.iter_mut().zip(&mut self.curves) {
            value.fill(&mut curve[..n]);
        }
        match self.kind {
            Kind::Oscillator { .. }
            | Kind::Supersaw { .. }
            | Kind::Fm { .. }
            | Kind::Additive { .. }
            | Kind::Noise { .. }
            | Kind::Sampler { .. } => {
                self.source(notes, flow, n);
                flow.width = Width::PerNote;
            }
            _ if flow.width != Width::Empty => self.effect(notes, flow, n),
            _ => {}
        }
    }

    fn source(&mut self, notes: &Notes, flow: &mut Flow, n: usize) {
        let t: &Tables = &TABLES;
        let sr = self.sr;
        let c = &self.curves;
        let mut common =
            Common { ratio: [0.0; CHUNK], amount: [0.0; CHUNK], drop_time: [0.0; CHUNK], level: [0.0; CHUNK] };
        if let Some(pitch) = &mut self.pitch {
            pitch.ratio.fill(&mut common.ratio[..n]);
            pitch.amount.fill(&mut common.amount[..n]);
            common.drop_time = c[DROP_TIME];
            common.level = c[LEVEL];
        }
        let mut freq = [0.0; CHUNK];
        let mut out = [0.0; CHUNK];

        if let Kind::Sampler { sample, at, step, shift } = &mut self.kind {
            let mut shifts = [0.0; CHUNK];
            shift.fill(&mut shifts[..n]);
            let Some(sample) = sample else { return };
            for v in 0..notes.voices {
                if notes.pressed[v] {
                    at[v] = 0.0;
                    step[v] = notes.pitch[v] / ROOT_HZ * shifts[0] * sample.rate / sr;
                }
                if step[v] == 0.0 {
                    continue;
                }
                for (i, o) in out[..n].iter_mut().enumerate() {
                    let k = at[v] as usize;
                    let a = sample.data.get(k).copied().unwrap_or(0.0) as f64;
                    let b = sample.data.get(k + 1).copied().unwrap_or(0.0) as f64;
                    *o = (a + (b - a) * (at[v] - k as f64)) * c[1][i];
                    at[v] += step[v];
                }
                if at[v] >= sample.data.len() as f64 {
                    step[v] = 0.0;
                }
                flow.add(v, &out[..n]);
            }
            return;
        }

        if let Kind::Noise { seed } = &mut self.kind {
            for v in (0..notes.voices).filter(|&v| notes.active[v]) {
                for i in 0..n {
                    *seed ^= *seed << 13;
                    *seed ^= *seed >> 17;
                    *seed ^= *seed << 5;
                    let white = *seed as f64 * (2.0 / u32::MAX as f64) - 1.0;
                    out[i] = white * notes.envelope[v][i] * c[0][i];
                }
                flow.add(v, &out[..n]);
            }
            return;
        }

        let wave = self.values.get(5).map_or(0, |w| w.target().round() as i32);
        let pitch = self.pitch.as_mut().unwrap();
        for v in 0..notes.voices {
            if !pitch.fill(v, notes, &common, sr, &mut freq[..n]) {
                // Asleep. The oscillators keep their place in time, as if they had been running,
                // so the next note does not always start from the same point of the wave.
                let turns = freq[n - 1] / sr * n as f64;
                match &mut self.kind {
                    Kind::Oscillator { phase, twist } => {
                        phase[v] = wrap(phase[v] + turns);
                        twist[v] = wrap(twist[v] + turns * c[6][n - 1] * 0.99);
                    }
                    Kind::Supersaw { phase, .. } => {
                        let detune = saw_detune(c[5][n - 1]);
                        for (p, offset) in phase[v].iter_mut().zip(SAW_OFFSETS) {
                            let t = turns.max(n as f64 / sr) * (1.0 + offset * detune);
                            *p = wrap(*p * 0.5 + 0.5 + t) * 2.0 - 1.0;
                        }
                    }
                    _ => {}
                }
                continue;
            }
            let f = &freq[..n];
            let o = &mut out[..n];
            match &mut self.kind {
                Kind::Oscillator { phase, twist } => {
                    oscillator(t, wave, f, &c[6], sr, &mut phase[v], &mut twist[v], o)
                }
                Kind::Supersaw { phase, filter } => {
                    supersaw(f, &c[5], &c[6], sr, &mut phase[v], &mut filter[v], o)
                }
                Kind::Fm { carrier, modulator } => {
                    for i in 0..n {
                        let mf = f[i] * c[5][i];
                        let m = mf * c[6][i] * t.sine(modulator[v]);
                        modulator[v] = wrap(modulator[v] + mf / sr);
                        o[i] = t.sine(carrier[v]);
                        carrier[v] = wrap(carrier[v] + (f[i] + m) / sr);
                    }
                }
                Kind::Additive { phase } => {
                    for i in 0..n {
                        let mut sum = 0.0;
                        for h in 1..=7 {
                            // harmonics above half the sample rate would fold back as false tones
                            if f[i] * (h as f64) < sr / 2.0 {
                                sum += t.sine(wrap(phase[v] * h as f64)) * c[4 + h][i];
                            }
                        }
                        phase[v] = wrap(phase[v] + f[i] / sr);
                        o[i] = sum * 0.4;
                    }
                }
                _ => unreachable!(),
            }
            if notes.active[v] {
                for i in 0..n {
                    o[i] *= notes.envelope[v][i] * common.level[i];
                }
                flow.add(v, o);
            }
        }
    }

    fn effect(&mut self, notes: &Notes, flow: &mut Flow, n: usize) {
        let t: &Tables = &TABLES;
        let sr = self.sr;
        let c = &self.curves;
        let lanes = if flow.width == Width::PerNote { notes.voices } else { 1 };
        match &mut self.kind {
            Kind::Filter { lanes: state, wobble, mode } => {
                let (cutoff, resonance, envelope) = (&c[1], &c[2], &c[3]);
                let mut moving = [0.0; CHUNK];
                for i in 0..n {
                    moving[i] = cutoff[i] * (1.0 + c[4][i] * t.sine(*wobble));
                    *wobble = wrap(*wobble + c[5][i] / sr);
                }
                let gains: [SvfGains; CHUNK] = {
                    let mut m = [0.0; CHUNK];
                    mode.fill(&mut m[..n]);
                    std::array::from_fn(|i| SvfGains::new(m[i]))
                };
                let limit = FILTER_MAX_HZ.min(sr / 6.0);
                for (v, (svf, tail)) in state.iter_mut().enumerate().take(lanes) {
                    let input = flow.live[v];
                    if !tail.wake(input) {
                        continue;
                    }
                    let lane = &mut flow.lane[v][..n];
                    if !input {
                        lane.fill(0.0);
                    }
                    let per_note = flow.width == Width::PerNote;
                    for i in 0..n {
                        let open =
                            if per_note { 1.0 + 8.0 * envelope[i] * notes.envelope[v][i] } else { 1.0 };
                        let hz = (moving[i] * open).clamp(20.0, limit);
                        let w = 2.0 * t.sine(hz / sr * 0.5);
                        lane[i] = svf.tick(lane[i], w, 1.0 / resonance[i], &gains[i]);
                    }
                    if tail.settle(input, lane) {
                        *svf = Svf::default();
                    }
                    flow.live[v] = true;
                }
            }
            Kind::Distortion => {
                for v in (0..lanes).filter(|&v| flow.live[v]) {
                    for (i, x) in flow.lane[v][..n].iter_mut().enumerate() {
                        let drive = c[0][i];
                        let shaped = t.tanh(drive * x.clamp(-1.0, 1.0)) / t.tanh(drive);
                        *x += (shaped - *x) * c[1][i];
                    }
                }
            }
            Kind::Bitcrush => {
                let levels = 2f64.powf(self.values[0].target().round()) / 2.0;
                for v in (0..lanes).filter(|&v| flow.live[v]) {
                    for (i, x) in flow.lane[v][..n].iter_mut().enumerate() {
                        let shaped = (x.clamp(-1.0, 1.0) * levels).round_ties_even() / levels;
                        *x += (shaped - *x) * c[1][i];
                    }
                }
            }
            Kind::Chorus { chorus, tail } => {
                let Some((lane, input)) = mono(flow, tail, n) else {
                    chorus.skip(n);
                    return;
                };
                for (i, x) in lane.iter_mut().enumerate() {
                    let wet = chorus.tick(t, *x, c[0][i]);
                    *x += (wet - *x) * c[1][i];
                }
                if tail.settle(input, lane) {
                    chorus.clear();
                }
            }
            Kind::Delay { line, tail } => {
                let Some((lane, input)) = mono(flow, tail, n) else { return };
                for (i, x) in lane.iter_mut().enumerate() {
                    let echo = line.read((c[0][i] * sr).max(1.0));
                    line.write(*x + echo * c[1][i]);
                    *x += echo * c[2][i];
                }
                if tail.settle(input, lane) {
                    line.clear();
                }
            }
            Kind::Reverb { reverb, tail } => {
                let Some((lane, input)) = mono(flow, tail, n) else { return };
                let mut wet = [0.0; CHUNK];
                reverb.process(lane, &c[0][..n], &c[1][..n], &mut wet[..n]);
                for (i, x) in lane.iter_mut().enumerate() {
                    let mix = c[2][i];
                    *x = wet[i] * mix.sqrt() + *x * (1.0 - mix).sqrt();
                }
                if tail.settle(input, lane) {
                    reverb.clear();
                }
            }
            _ => unreachable!(),
        }
    }
}

/// Mixes the notes into one lane for an effect with a tail. None = the effect sleeps.
fn mono<'a>(flow: &'a mut Flow, tail: &mut Tail, n: usize) -> Option<(&'a mut [f64], bool)> {
    flow.mix_down(n);
    let input = flow.live[0];
    if !tail.wake(input) {
        return None;
    }
    flow.live[0] = true;
    Some((&mut flow.lane[0][..n], input))
}

/// Sine, saw, square and triangle whose edges are rounded off to limit false tones.
#[allow(clippy::too_many_arguments)]
#[inline(always)]
fn oscillator(
    t: &Tables, wave: i32, freq: &[f64], bright: &Buf, sr: f64,
    phase: &mut f64, twist: &mut f64, out: &mut [f64],
) {
    use std::f64::consts::FRAC_2_PI;
    for (i, o) in out.iter_mut().enumerate() {
        let f = freq[i].clamp(1e-5, sr / 4.0);
        let sharp = bright[i];
        let p = *phase;
        *o = match wave {
            0 => {
                // Brightness makes the loudness of the sine sway slowly
                *twist = wrap(*twist + f / sr * sharp * 0.99);
                let sway = 0.5 * sharp * t.sine(wrap(*twist + 0.25)) + 0.5 * sharp + 1.0 - sharp;
                sway * t.sine(p)
            }
            1 => {
                let harmonics = (sharp * 46.0 + 4.0).min((sr / 4.0 / f).floor());
                let x = wrap(p + 0.5) * 2.0 - 1.0;
                x - t.tanh(harmonics * x) / t.tanh(harmonics)
            }
            2 => {
                let harmonics = (sharp * 46.0 + 4.0).min((sr / 8.0 / f).floor());
                (harmonics * t.sine(p)).atan() * FRAC_2_PI
            }
            _ => {
                let blend = sharp.min((sr / 4.0 / f).floor() / 36.0);
                let round = t.sine(p).tan() * FRAC_2_PI;
                let edge = 4.0 * (0.5 - (wrap(p + 0.25) - 0.5).abs()) - 1.0;
                round + (edge - round) * blend
            }
        };
        *phase = wrap(p + f / sr);
    }
}

const SAW_OFFSETS: [f64; 7] = [-0.110023, -0.0628844, -0.0195236, 0.0, 0.0199122, 0.0621654, 0.107452];

fn saw_detune(spread: f64) -> f64 {
    (spread * 126.0 / 127.0).powi(6)
}

/// Seven detuned saws (the JP-8000 recipe) and a high-pass at the note's own pitch.
fn supersaw(
    freq: &[f64], spread: &Buf, center: &Buf, sr: f64,
    phase: &mut [f64; 7], z: &mut [f64; 4], out: &mut [f64],
) {
    let mut last = -1.0;
    let (mut c, mut alpha) = (0.0, 0.0);
    for (i, o) in out.iter_mut().enumerate() {
        let f = freq[i].clamp(1.0, sr / 2.0);
        if f != last {
            last = f;
            let (sin, cos) = (std::f64::consts::TAU * f / sr).sin_cos();
            c = cos;
            alpha = sin * 0.5;
        }
        let detune = saw_detune(spread[i]);
        let b = center[i] * 126.0 / 127.0;
        let middle = 0.99785 - 0.55366 * b;
        let mut sum = 0.0;
        for (k, p) in phase.iter_mut().enumerate() {
            let side = 0.044372 + 1.2841 * b - if k < 3 { 0.79174 } else { 0.73764 } * b * b;
            sum += *p * if k == 3 { middle } else { side };
            *p += 2.0 * f * (1.0 + SAW_OFFSETS[k] * detune) / sr;
            if *p >= 1.0 {
                *p -= 2.0;
            }
        }
        let y = ((1.0 + c) * 0.5 * (sum - 2.0 * z[0] + z[1]) + 2.0 * c * z[2] - (1.0 - alpha) * z[3])
            / (1.0 + alpha);
        *z = [sum, z[0], y, z[2]];
        *o = y * 0.2;
    }
}
