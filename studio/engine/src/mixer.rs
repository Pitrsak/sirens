//! What happens to the sound of a track on its way out: its channel (volume, pan, mute, ducking),
//! and the limiter behind the master volume.

use crate::dsp::Smooth;
use crate::params::{self, MIX};
use crate::CHUNK;

const VOLUME: usize = 0;
const PAN: usize = 1;
const DUCK: usize = 2;
const RECOVER: usize = 3;

const GLIDE: f64 = 0.02; // how long volume, pan and mute take to change (s)
const DUCK_ATTACK: f64 = 0.004; // how fast the sound ducks (s)

/// Gets out of the way of another track: each note there turns this one down, then it comes back.
struct Duck {
    time: f64,  // since the note (s)
    from: f64,  // how far it was down when the note came
    depth: f64, // 0 = up, 1 = all the way down
}

impl Duck {
    fn trigger(&mut self) {
        self.time = 0.0;
        self.from = self.depth;
    }

    #[inline(always)]
    fn next(&mut self, recover: f64, dt: f64) -> f64 {
        if self.time < DUCK_ATTACK {
            self.depth = self.from + (1.0 - self.from) * self.time / DUCK_ATTACK;
        } else {
            // stays down for a while, then rises smoothly
            let u = ((self.time - DUCK_ATTACK) / recover).min(1.0);
            self.depth = if u < 1.0 { 0.5 + 0.5 * (std::f64::consts::PI * u).cos() } else { 0.0 };
        }
        self.time += dt;
        self.depth
    }

    fn resting(&self) -> bool {
        self.depth == 0.0 && self.time >= DUCK_ATTACK
    }
}

pub struct Channel {
    values: [f64; MIX.len()],
    open: bool,
    /// The track whose notes turn this one down; 0 = none.
    pub duck_by: u32,
    duck: Duck,
    mono: Smooth,
    left: Smooth,
    right: Smooth,
    level: f64, // the loudest sample since the last look
    dt: f64,
}

impl Channel {
    pub fn new(sr: f64) -> Self {
        let glide = || Smooth::new(0.0, GLIDE, sr);
        let mut channel = Channel {
            values: std::array::from_fn(|i| MIX[i].default),
            open: true,
            duck_by: 0,
            duck: Duck { time: f64::INFINITY, from: 0.0, depth: 0.0 },
            mono: glide(),
            left: glide(),
            right: glide(),
            level: 0.0,
            dt: 1.0 / sr,
        };
        channel.aim(true);
        channel
    }

    pub fn set(&mut self, param: usize, value: f64, now: bool) {
        let Some(p) = MIX.get(param) else { return };
        self.values[param] = params::limit(p, value);
        self.aim(now);
    }

    /// Closed = silent, but its notes play on, so they still duck others.
    pub fn open(&mut self, open: bool, now: bool) {
        self.open = open;
        self.aim(now);
    }

    fn aim(&mut self, now: bool) {
        let db = self.values[VOLUME];
        let gain = if self.open && db > MIX[VOLUME].lo { 10f64.powf(db / 20.0) } else { 0.0 };
        // equal power: as loud on the side as in the middle
        let angle = (self.values[PAN] / 100.0 + 1.0) * std::f64::consts::FRAC_PI_4;
        for (smooth, target) in
            [(&mut self.mono, gain), (&mut self.left, gain * angle.cos()), (&mut self.right, gain * angle.sin())]
        {
            if now { smooth.snap(target) } else { smooth.set(target) }
        }
    }

    pub fn trigger(&mut self) {
        self.duck.trigger();
    }

    /// Adds the track to the left, right and mono mix.
    pub fn process(&mut self, sound: &mut [f64], [left, right, mono]: [&mut [f64]; 3]) {
        if self.duck_by > 0 && !self.duck.resting() {
            for x in sound.iter_mut() {
                *x *= 1.0 - self.values[DUCK] * self.duck.next(self.values[RECOVER], self.dt);
            }
        }
        let mut gain = [0.0; CHUNK];
        let n = sound.len();
        for (smooth, out) in [(&mut self.left, left), (&mut self.right, right)] {
            smooth.fill(&mut gain[..n]);
            for i in 0..n {
                out[i] += sound[i] * gain[i];
            }
        }
        self.mono.fill(&mut gain[..n]);
        for i in 0..n {
            let y = sound[i] * gain[i];
            mono[i] += y;
            self.level = self.level.max(y.abs());
        }
    }

    /// The loudest sample since the last call.
    pub fn take_level(&mut self) -> f64 {
        std::mem::take(&mut self.level)
    }
}

const CEILING: f64 = 0.966; // -0.3 dB
const LIMIT_RELEASE: f64 = 0.08; // how fast the volume comes back after a loud moment (s)

/// Turns loud moments down just before they come, instead of cutting them off. The sound waits
/// `AHEAD` samples, so there is time to do it smoothly. Quieter sound passes unchanged.
pub struct Limiter {
    sound: [[f64; 2]; Limiter::AHEAD],
    wanted: [f64; Limiter::AHEAD], // the gain each waiting sample needs
    gains: [f64; Limiter::AHEAD],  // those held and released; their average is what is used
    at: usize,
    lowest: f64, // of `wanted`
    hold: usize, // samples until `lowest` leaves the window
    gain: f64,
    sum: f64,
    unity: usize, // how many gains in a row were 1
    release: f64,
    reduction: f64, // the lowest gain since the last look
    level: f64,     // the loudest sample since the last look
}

impl Limiter {
    pub const AHEAD: usize = 64;

    pub fn new(sr: f64) -> Self {
        Limiter {
            sound: [[0.0; 2]; Self::AHEAD],
            wanted: [1.0; Self::AHEAD],
            gains: [1.0; Self::AHEAD],
            at: 0,
            lowest: 1.0,
            hold: 0,
            gain: 1.0,
            sum: Self::AHEAD as f64,
            unity: Self::AHEAD,
            release: 1.0 - (-1.0 / (LIMIT_RELEASE * sr)).exp(),
            reduction: 1.0,
            level: 0.0,
        }
    }

    #[inline(always)]
    pub fn next(&mut self, new: [f64; 2]) -> [f64; 2] {
        let peak = new[0].abs().max(new[1].abs());
        let wanted = if peak > CEILING { CEILING / peak } else { 1.0 };
        self.wanted[self.at] = wanted;
        if wanted <= self.lowest {
            self.lowest = wanted;
            self.hold = Self::AHEAD;
        }
        self.hold -= 1;

        self.gain += (1.0 - self.gain) * self.release;
        if self.gain > 0.99999 {
            self.gain = 1.0;
        }
        self.gain = self.gain.min(self.lowest);
        self.reduction = self.reduction.min(self.gain);
        self.sum += self.gain - self.gains[self.at];
        self.gains[self.at] = self.gain;
        self.unity = if self.gain == 1.0 { self.unity + 1 } else { 0 };
        if self.unity >= Self::AHEAD {
            self.sum = Self::AHEAD as f64; // no rounding errors pile up
        }

        self.sound[self.at] = new;
        self.at = (self.at + 1) % Self::AHEAD;
        if self.hold == 0 {
            // the lowest one has just been used; the next lowest and when it leaves
            let (mut lowest, mut hold) = (1.0, Self::AHEAD);
            for i in 1..Self::AHEAD {
                let wanted = self.wanted[(self.at + i) % Self::AHEAD];
                if wanted <= lowest {
                    (lowest, hold) = (wanted, i);
                }
            }
            (self.lowest, self.hold) = (lowest, hold);
        }
        let gain = self.sum / Self::AHEAD as f64;
        let out = self.sound[self.at].map(|x| (x * gain).clamp(-1.0, 1.0));
        self.level = self.level.max(out[0].abs()).max(out[1].abs());
        out
    }

    /// The loudest sample that came out since the last call.
    pub fn take_level(&mut self) -> f64 {
        std::mem::take(&mut self.level)
    }

    /// The lowest gain since the last call: 1 = nothing was too loud.
    pub fn take_reduction(&mut self) -> f64 {
        std::mem::replace(&mut self.reduction, 1.0)
    }
}

const CLICK_FADE: f64 = 0.012; // seconds
const CLICK_LEVEL: f64 = 0.6;

/// Short beeps that count the beats, higher on the first one of a bar.
pub struct Metronome {
    sr: f64,
    phase: f64,
    step: f64,
    level: f64,
    fade: f64,
}

impl Metronome {
    pub fn new(sr: f64) -> Self {
        Metronome { sr, phase: 0.0, step: 0.0, level: 0.0, fade: (-1.0 / (CLICK_FADE * sr)).exp() }
    }

    pub fn click(&mut self, first: bool) {
        self.phase = 0.0;
        self.step = std::f64::consts::TAU * if first { 1760.0 } else { 1174.7 } / self.sr;
        self.level = CLICK_LEVEL;
    }

    #[inline(always)]
    pub fn next(&mut self) -> f64 {
        if self.level < 1e-5 {
            return 0.0;
        }
        let sound = self.phase.sin() * self.level;
        self.phase += self.step;
        self.level *= self.fade;
        sound
    }
}
