//! An instrument: notes, their envelope and the blocks that make the sound.

use crate::blocks::{Block, Flow, Notes};
use crate::dsp::{Adsr, AdsrTimes, Smooth};
use crate::params;
use crate::{CHUNK, VOICES};

const VOLUME: usize = 4;
const FADE: f64 = 0.005; // how fast the sound dips while the blocks are rewired (s)

/// A new order of blocks, waiting for a moment of silence.
struct Rewire {
    order: Vec<(u32, bool)>, // id, enabled
    new: Vec<Block>,
}

pub struct Instrument {
    blocks: Vec<Block>,
    next: Option<Rewire>,
    leaving: bool,
    gate: f64, // 1 = open; closes for a rewire, so it does not click
    quiet: bool,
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
            next: None,
            leaving: false,
            gate: 1.0,
            quiet: true,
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

    /// Sets a slider of the instrument (owner 0) or of a block (its id).
    pub fn set(&mut self, owner: u32, param: usize, value: f64, now: bool) {
        if owner > 0 {
            if let Some(block) = self.block(owner) {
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

    /// A block by its id; also one that waits to be wired in.
    pub fn block(&mut self, id: u32) -> Option<&mut Block> {
        let new = self.next.iter_mut().flat_map(|n| &mut n.new);
        new.chain(&mut self.blocks).find(|b| b.id == id)
    }

    /// Whether a block is there and running, so an update can keep it as it is.
    pub fn keeps(&mut self, id: u32, enabled: bool) -> bool {
        self.block(id).is_some_and(|b| b.enabled || !enabled)
    }

    /// Replaces the chain of blocks: `order` is (id, enabled), `new` holds those not there yet.
    pub fn rewire(&mut self, order: Vec<(u32, bool)>, new: Vec<Block>) {
        self.apply_rewire();
        if !new.is_empty() || !self.blocks.iter().map(|b| (b.id, b.enabled)).eq(order.iter().copied()) {
            self.next = Some(Rewire { order, new });
        }
        if self.quiet {
            self.apply_rewire();
        }
    }

    fn apply_rewire(&mut self) {
        let Some(Rewire { order, new: mut pool }) = self.next.take() else { return };
        pool.append(&mut self.blocks); // new ones first: they replace old ones with the same id
        for (id, enabled) in order {
            if let Some(i) = pool.iter().position(|b| b.id == id) {
                let mut block = pool.remove(i);
                block.enabled = enabled;
                self.blocks.push(block);
            }
        }
    }

    /// Nothing sounds, so changes need no glide.
    pub fn quiet(&self) -> bool {
        self.quiet
    }

    /// Fades out for good (the track was removed).
    pub fn leave(&mut self) {
        self.leaving = true;
    }

    pub fn gone(&self) -> bool {
        self.leaving && (self.gate == 0.0 || self.quiet)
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

    /// Adds `out.len()` samples (at most CHUNK) of this instrument to `out`.
    pub fn process(&mut self, out: &mut [f64]) {
        let n = out.len();
        if self.next.is_some() && self.gate == 0.0 {
            self.apply_rewire();
        }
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
        if self.gate < 1.0 || self.leaving || self.next.is_some() {
            let step = if self.leaving || self.next.is_some() { -1.0 } else { 1.0 } * self.dt / FADE;
            for v in &mut volume[..n] {
                *v *= self.gate;
                self.gate = (self.gate + step).clamp(0.0, 1.0);
            }
        }
        let mut peak = 0.0f64;
        if self.flow.live[0] {
            for i in 0..n {
                let y = self.flow.lane[0][i] * volume[i];
                peak = peak.max(y.abs());
                out[i] += y;
            }
        }
        self.quiet = peak == 0.0;
    }
}
