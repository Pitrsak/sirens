//! Signal processing building blocks.

use std::sync::LazyLock;

const SINE_SIZE: usize = 4096;
const TANH_SIZE: usize = 8192;
const TANH_RANGE: f64 = 9.0; // tanh(9) is 1 to seven digits

/// Precomputed curves, read with linear interpolation (error under 1e-6).
pub struct Tables {
    sine: [f32; SINE_SIZE + 1],
    tanh: [f32; TANH_SIZE + 2],
}

pub static TABLES: LazyLock<Box<Tables>> = LazyLock::new(|| {
    let mut t = Box::new(Tables { sine: [0.0; SINE_SIZE + 1], tanh: [0.0; TANH_SIZE + 2] });
    for (i, v) in t.sine.iter_mut().enumerate() {
        *v = (std::f64::consts::TAU * i as f64 / SINE_SIZE as f64).sin() as f32;
    }
    for (i, v) in t.tanh.iter_mut().enumerate() {
        *v = (TANH_RANGE * i as f64 / TANH_SIZE as f64).tanh() as f32;
    }
    t
});

impl Tables {
    /// Sine of a phase in turns; the phase must be in 0..=1.
    #[inline(always)]
    pub fn sine(&self, phase: f64) -> f64 {
        let x = phase * SINE_SIZE as f64;
        let i = (x as usize).min(SINE_SIZE - 1);
        let a = self.sine[i] as f64;
        a + (self.sine[i + 1] as f64 - a) * (x - i as f64)
    }

    #[inline(always)]
    pub fn tanh(&self, x: f64) -> f64 {
        let y = x.abs() * (TANH_SIZE as f64 / TANH_RANGE);
        let v = if y >= TANH_SIZE as f64 {
            1.0
        } else {
            let i = y as usize;
            let a = self.tanh[i] as f64;
            a + (self.tanh[i + 1] as f64 - a) * (y - i as f64)
        };
        v.copysign(x)
    }
}

/// Keeps a phase in 0..1.
#[inline(always)]
pub fn wrap(phase: f64) -> f64 {
    if (0.0..1.0).contains(&phase) { phase } else { phase - phase.floor() }
}

/// A slider value that glides to its target in a straight line, so changes do not click.
#[derive(Clone)]
pub struct Smooth {
    now: f64,
    target: f64,
    step: f64,
    left: u32,
    ramp: u32,
}

impl Smooth {
    pub fn new(value: f64, seconds: f64, sample_rate: f64) -> Self {
        Smooth { now: value, target: value, step: 0.0, left: 0, ramp: ((seconds * sample_rate) as u32).max(1) }
    }

    pub fn set(&mut self, value: f64) {
        if value != self.target {
            self.target = value;
            self.left = self.ramp;
            self.step = (value - self.now) / self.ramp as f64;
        }
    }

    /// Jumps to the value without a glide.
    pub fn snap(&mut self, value: f64) {
        self.now = value;
        self.target = value;
        self.left = 0;
    }

    pub fn target(&self) -> f64 {
        self.target
    }

    #[inline(always)]
    pub fn next(&mut self) -> f64 {
        if self.left > 0 {
            self.left -= 1;
            self.now = if self.left == 0 { self.target } else { self.now + self.step };
        }
        self.now
    }

    pub fn fill(&mut self, out: &mut [f64]) {
        if self.left == 0 {
            out.fill(self.now);
        } else {
            out.iter_mut().for_each(|v| *v = self.next());
        }
    }
}

/// Note envelope: attack, decay, sustain, release in straight lines.
#[derive(Clone, Default)]
pub struct Adsr {
    held: bool,
    time: f64,
    peak: f64,
    from: f64,
    top: f64,
    value: f64,
}

pub struct AdsrTimes {
    pub attack: f64,
    pub decay: f64,
    pub sustain: f64,
    pub release: f64,
}

impl Adsr {
    pub fn press(&mut self, velocity: f64) {
        self.held = true;
        self.time = 0.0;
        self.peak = velocity;
        self.from = self.value;
    }

    pub fn release(&mut self) {
        if self.held {
            self.held = false;
            self.time = 0.0;
            self.top = self.value;
        }
    }

    pub fn active(&self) -> bool {
        self.held || self.value != 0.0
    }

    pub fn fill(&mut self, t: &AdsrTimes, dt: f64, out: &mut [f64]) {
        if !self.active() {
            out.fill(0.0);
            return;
        }
        let sustain = self.peak * t.sustain;
        for v in out {
            self.value = if self.held {
                if self.time <= t.attack {
                    self.from + (self.peak - self.from) * self.time / t.attack
                } else if self.time <= t.attack + t.decay {
                    sustain + (self.peak - sustain) * (t.decay - (self.time - t.attack)) / t.decay
                } else {
                    sustain
                }
            } else if self.time <= t.release {
                self.top * (1.0 - self.time / t.release)
            } else {
                0.0
            };
            *v = self.value;
            self.time += dt;
        }
    }
}

/// Two state-variable filters in a row. `mode` blends low-pass (0), band-pass (0.5), high-pass (1).
#[derive(Clone, Default)]
pub struct Svf {
    y1: f64,
    y2: f64,
    y3: f64,
    y4: f64,
}

pub struct SvfGains {
    low: f64,
    band: f64,
    high: f64,
}

impl SvfGains {
    #[inline(always)]
    pub fn new(mode: f64) -> Self {
        SvfGains {
            low: (0.5 - mode).max(0.0),
            high: (mode - 0.5).max(0.0),
            band: if mode <= 0.5 { mode } else { 1.0 - mode },
        }
    }
}

impl Svf {
    /// `w` is 2 * sin(pi * cutoff / sample_rate), `damp` is 1 / resonance.
    #[inline(always)]
    pub fn tick(&mut self, x: f64, w: f64, damp: f64, g: &SvfGains) -> f64 {
        let low = self.y2 + w * self.y1;
        let high = x - low - damp * self.y1;
        let band = w * high + self.y1;
        self.y1 = band;
        self.y2 = low;
        let mid = low * g.low + high * g.high + band * g.band;
        let low = self.y4 + w * self.y3;
        let high = mid - low - damp * self.y3;
        let band = w * high + self.y3;
        self.y3 = band;
        self.y4 = low;
        low * g.low + high * g.high + band * g.band
    }
}

/// Delay line with a fractional read position.
pub struct Line {
    buf: Vec<f32>,
    at: usize,
}

impl Line {
    pub fn new(max_samples: usize) -> Self {
        Line { buf: vec![0.0; max_samples + 2], at: 0 }
    }

    /// The sample written `delay` samples ago (delay >= 1).
    #[inline(always)]
    pub fn read(&self, delay: f64) -> f64 {
        let n = self.buf.len();
        let mut pos = self.at as f64 - delay;
        if pos < 0.0 {
            pos += n as f64;
        }
        let i = (pos as usize).min(n - 1);
        let a = self.buf[i] as f64;
        let b = self.buf[if i + 1 == n { 0 } else { i + 1 }] as f64;
        a + (b - a) * (pos - i as f64)
    }

    #[inline(always)]
    pub fn write(&mut self, x: f64) {
        self.buf[self.at] = x as f32;
        self.at += 1;
        if self.at == self.buf.len() {
            self.at = 0;
        }
    }

    pub fn clear(&mut self) {
        self.buf.fill(0.0);
    }
}

const COMBS: [f64; 8] = [1116.0, 1188.0, 1277.0, 1356.0, 1422.0, 1491.0, 1557.0, 1617.0];
const ALLPASSES: [f64; 4] = [556.0, 441.0, 341.0, 225.0];

struct Ring {
    buf: Vec<f32>,
    at: usize,
    state: f64,
}

/// Freeverb (Jezar at Dreampoint, public domain design): 8 parallel combs, then 4 all-passes.
pub struct Freeverb {
    combs: Vec<Ring>,
    allpasses: Vec<Ring>,
}

impl Freeverb {
    pub fn new(sample_rate: f64) -> Self {
        let ring = |n: &f64| Ring {
            buf: vec![0.0; (n / 44100.0 * sample_rate + 0.5) as usize],
            at: 0,
            state: 0.0,
        };
        Freeverb { combs: COMBS.iter().map(ring).collect(), allpasses: ALLPASSES.iter().map(ring).collect() }
    }

    /// Wet signal for each input sample.
    pub fn process(&mut self, input: &[f64], size: &[f64], damping: &[f64], wet: &mut [f64]) {
        wet.fill(0.0);
        for c in &mut self.combs {
            for i in 0..input.len() {
                let x = c.buf[c.at] as f64;
                wet[i] += x;
                c.state = x + (c.state - x) * damping[i] * 0.5;
                c.buf[c.at] = (c.state * (size[i] * 0.29 + 0.7) + input[i]) as f32;
                c.at += 1;
                if c.at == c.buf.len() {
                    c.at = 0;
                }
            }
        }
        for a in &mut self.allpasses {
            for v in wet.iter_mut() {
                let old = a.buf[a.at] as f64;
                a.buf[a.at] = (old * 0.5 + *v) as f32;
                *v = old - *v;
                a.at += 1;
                if a.at == a.buf.len() {
                    a.at = 0;
                }
            }
        }
        wet.iter_mut().for_each(|v| *v *= 0.015);
    }

    pub fn clear(&mut self) {
        for r in self.combs.iter_mut().chain(&mut self.allpasses) {
            r.buf.fill(0.0);
            r.state = 0.0;
        }
    }
}

/// Delay (samples), depth (samples) and speed (Hz) of the eight chorus copies.
const COPIES: [(f64, f64, f64); 8] = [
    (384.0, 44.0, 1.879), (450.0, 53.0, 1.654), (489.0, 57.0, 1.342), (553.0, 62.0, 1.231),
    (591.0, 66.0, 0.879), (662.0, 71.0, 0.657), (753.0, 88.0, 0.465), (785.0, 101.0, 0.254),
];

pub struct Chorus {
    lines: Vec<Line>,
    phases: [f64; 8],
    scale: f64,
    sample_rate: f64,
}

impl Chorus {
    pub fn new(sample_rate: f64) -> Self {
        let scale = sample_rate / 44100.0;
        Chorus {
            lines: COPIES.iter().map(|c| Line::new(((c.0 + c.1 * 5.0) * scale) as usize + 2)).collect(),
            phases: [0.0; 8],
            scale,
            sample_rate,
        }
    }

    #[inline(always)]
    pub fn tick(&mut self, t: &Tables, x: f64, depth: f64) -> f64 {
        let mut sum = 0.0;
        for (i, line) in self.lines.iter_mut().enumerate() {
            let (delay, dev, hz) = COPIES[i];
            let d = (delay + dev * depth * t.sine(self.phases[i])) * self.scale;
            self.phases[i] = wrap(self.phases[i] + hz / self.sample_rate);
            let y = line.read(d.max(1.0));
            line.write(x + y * 0.25);
            sum += y;
        }
        sum * 0.25
    }

    /// Lets time pass while the chorus sleeps.
    pub fn skip(&mut self, samples: usize) {
        for (phase, copy) in self.phases.iter_mut().zip(COPIES) {
            *phase = wrap(*phase + copy.2 / self.sample_rate * samples as f64);
        }
    }

    pub fn clear(&mut self) {
        self.lines.iter_mut().for_each(Line::clear);
    }
}
