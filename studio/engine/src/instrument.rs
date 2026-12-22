//! An instrument: notes, their envelope and the blocks that make the sound.

use crate::blocks::{Block, Flow, Notes};
use crate::dsp::{Adsr, AdsrTimes, Smooth};
use crate::params;
use crate::{CHUNK, VOICES};

const VOLUME: usize = 4;

pub struct Instrument {
    pub blocks: Vec<Block>,
    values: [f64; params::INSTRUMENT.len()],
    volume: Smooth,
    envelopes: [Adsr; VOICES],
    held: [Option<u8>; VOICES], // the note each voice is holding
    age: [u64; VOICES],
    clock: u64,
    last: usize,
    notes: Box<Notes>,
    flow: Box<Flow>,
    dt: f64,
}

impl Instrument {
    pub fn new(sr: f64, voices: usize) -> Self {
        Instrument {
            blocks: Vec::new(),
            values: std::array::from_fn(|i| params::INSTRUMENT[i].default),
            volume: Smooth::new(params::INSTRUMENT[VOLUME].default, 0.03, sr),
            envelopes: Default::default(),
            held: [None; VOICES],
            age: [0; VOICES],
            clock: 0,
            last: 0,
            notes: Box::new(Notes {
                voices: voices.clamp(1, VOICES),
                pitch: [0.0; VOICES],
                pressed: [false; VOICES],
                active: [false; VOICES],
                envelope: [[0.0; CHUNK]; VOICES],
            }),
            flow: Box::new(Flow::new()),
            dt: 1.0 / sr,
        }
    }

    /// Sets a slider of the instrument (owner 0) or of a block (owner 1, 2, ...).
    pub fn set(&mut self, owner: usize, param: usize, value: f64, now: bool) {
        if owner > 0 {
            if let Some(block) = self.blocks.get_mut(owner - 1) {
                block.set(param, value, now);
            }
            return;
        }
        let Some(p) = params::INSTRUMENT.get(param) else { return };
        let value = if value.is_finite() { value.clamp(p.lo, p.hi) } else { p.default };
        self.values[param] = value;
        if param == VOLUME {
            if now { self.volume.snap(value) } else { self.volume.set(value) }
        }
    }

    pub fn note_on(&mut self, pitch: u8, velocity: u8) {
        if self.held.contains(&Some(pitch)) {
            return; // already sounding
        }
        let n = self.notes.voices;
        // The next free voice in turn, so released notes can fade out undisturbed.
        // When all are held, the oldest note gives way.
        let voice = (1..=n)
            .map(|i| (self.last + i) % n)
            .find(|&v| self.held[v].is_none())
            .unwrap_or_else(|| (0..n).min_by_key(|&v| self.age[v]).unwrap());
        self.clock += 1;
        self.age[voice] = self.clock;
        self.last = voice;
        self.held[voice] = Some(pitch);
        self.notes.pitch[voice] = 440.0 * 2f64.powf((pitch as f64 - 69.0) / 12.0);
        self.notes.pressed[voice] = true;
        self.envelopes[voice].press(velocity as f64 / 127.0);
    }

    pub fn note_off(&mut self, pitch: u8) {
        if let Some(v) = self.held.iter().position(|h| *h == Some(pitch)) {
            self.held[v] = None;
            self.envelopes[v].release();
        }
    }

    /// Adds `out.len()` samples (at most CHUNK) of this instrument to `out`; returns the peak.
    pub fn process(&mut self, out: &mut [f64]) -> f64 {
        let n = out.len();
        let [attack, decay, sustain, release, _] = self.values;
        let times = AdsrTimes { attack, decay, sustain, release };
        for v in 0..self.notes.voices {
            self.envelopes[v].fill(&times, self.dt, &mut self.notes.envelope[v][..n]);
            self.notes.active[v] = self.envelopes[v].active()
                || self.notes.envelope[v][..n].iter().any(|e| *e != 0.0);
        }
        self.flow.clear();
        for block in self.blocks.iter_mut().filter(|b| b.enabled) {
            block.process(&self.notes, &mut self.flow, n);
        }
        self.notes.pressed = [false; VOICES];
        self.flow.mix_down(n);
        let mut volume = [0.0; CHUNK];
        self.volume.fill(&mut volume[..n]);
        let mut peak = 0.0f64;
        if self.flow.live[0] {
            for i in 0..n {
                let y = self.flow.lane[0][i] * volume[i];
                peak = peak.max(y.abs());
                out[i] += y;
            }
        }
        peak
    }
}
