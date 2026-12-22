//! The whole instrument rack of a song, its sequencer and the master output.

use crate::blocks::{Block, Sample};
use crate::dsp::Smooth;
use crate::instrument::Instrument;
use crate::params::{self, index_of};
use crate::song::{Lane, Lanes, Pattern, SongFile, TrackFile, MAX_TRACKS, TICKS_PER_BAR};
use crate::{CHUNK, VOICES};
use std::sync::Arc;

const PATTERNS: &str = "ABCDEFGH";
const CENTER: f64 = std::f64::consts::FRAC_1_SQRT_2; // equal power to both speakers

#[derive(Clone, Copy, PartialEq)]
pub enum Mode {
    /// Every track repeats its current pattern.
    Loop,
    /// The arrangement, over and over.
    Song,
    /// The arrangement once, then stop.
    Once,
}

struct Track {
    instrument: Instrument,
    patterns: Vec<Pattern>,
    current: usize,
    arrangement: Vec<Option<(usize, i64)>>, // per bar: pattern and the tick inside it
    lanes: Vec<Lane>,
    muted: bool,
    peak: f64,
}

struct Pending {
    ticks: i64,
    track: usize,
    pitch: u8,
}

pub struct Engine {
    sr: f64,
    voices: usize,
    tracks: Vec<Track>,
    tempo: f64,
    last_bar: i64,
    mode: Mode,
    playing: bool,
    start_bar: i64,
    tick: i64,
    position: i64,
    wait: f64, // samples until the next tick
    pending: Vec<Pending>,
    master: Smooth,
}

impl Engine {
    pub fn new(sample_rate: f64) -> Self {
        Engine {
            sr: sample_rate,
            voices: VOICES,
            tracks: Vec::new(),
            tempo: 110.0,
            last_bar: 1,
            mode: Mode::Song,
            playing: false,
            start_bar: 0,
            tick: 0,
            position: 0,
            wait: 0.0,
            pending: Vec::new(),
            master: Smooth::new(0.5, 0.05, sample_rate),
        }
    }

    /// Fewer voices per instrument (takes effect with the next load).
    pub fn set_voices(&mut self, voices: usize) {
        self.voices = voices.clamp(1, VOICES);
    }

    pub fn load(&mut self, json: &[u8]) -> Result<(), String> {
        let file: SongFile = serde_json::from_slice(json).map_err(|e| e.to_string())?;
        self.stop();
        self.set_tempo(file.tempo);
        let bars = file.bars.clamp(4.0, 512.0) as usize;
        self.tracks = file.tracks.iter().take(MAX_TRACKS).map(|t| self.build(t, bars)).collect();
        let used = |t: &Track| t.arrangement.iter().rposition(Option::is_some).map_or(0, |b| b + 1);
        self.last_bar = self.tracks.iter().map(used).max().unwrap_or(0).max(1) as i64;
        self.position = 0;
        Ok(())
    }

    fn build(&self, file: &TrackFile, bars: usize) -> Track {
        let mut instrument = Instrument::new(self.sr, self.voices);
        let mut lanes = Vec::new();
        for (label, value) in &file.instrument {
            if let Some(i) = index_of(&params::INSTRUMENT, label) {
                instrument.set(0, i, *value, true);
            }
        }
        add_lanes(&mut lanes, 0, &params::INSTRUMENT, &file.automation);
        for item in &file.blocks {
            let Some(mut block) = Block::new(&item.block, self.sr) else { continue };
            for (label, value) in &item.values {
                if let Some(i) = index_of(block.params, label) {
                    block.set(i, *value, true);
                }
            }
            block.enabled = item.enabled;
            add_lanes(&mut lanes, instrument.blocks.len() + 1, block.params, &item.automation);
            instrument.blocks.push(block);
        }

        let patterns: Vec<Pattern> = PATTERNS
            .chars()
            .map(|c| Pattern::load(file.patterns.get(c.encode_utf8(&mut [0; 4]) as &str).unwrap_or(&Default::default())))
            .collect();
        let find = |name: &str| (name.len() == 1).then(|| PATTERNS.find(name)).flatten();
        // Bars in a row with the same pattern play it on: its 2nd bar, 3rd bar, ...
        let mut arrangement: Vec<Option<(usize, i64)>> = Vec::with_capacity(bars);
        for bar in 0..bars {
            let here = file.arrangement.get(&bar.to_string()).and_then(|n| find(n));
            arrangement.push(here.map(|p| match arrangement.last() {
                Some(Some((q, offset))) if *q == p => (p, (offset + TICKS_PER_BAR) % patterns[p].ticks),
                _ => (p, 0),
            }));
        }
        Track {
            instrument,
            current: find(&file.current).unwrap_or(0),
            patterns,
            arrangement,
            lanes,
            muted: file.muted,
            peak: 0.0,
        }
    }

    pub fn play(&mut self, mode: Mode, bar: i64) {
        self.stop();
        self.mode = mode;
        self.start_bar = if (0..self.last_bar).contains(&bar) { bar } else { 0 };
        self.tick = if mode == Mode::Loop { 0 } else { self.start_bar * TICKS_PER_BAR };
        self.wait = 0.0;
        self.playing = true;
    }

    pub fn stop(&mut self) {
        self.playing = false;
        for p in self.pending.drain(..) {
            self.tracks[p.track].instrument.note_off(p.pitch);
        }
    }

    pub fn playing(&self) -> bool {
        self.playing
    }

    /// The tick being played (48 per bar).
    pub fn position(&self) -> i64 {
        self.position
    }

    pub fn last_bar(&self) -> i64 {
        self.last_bar
    }

    pub fn set_tempo(&mut self, bpm: f64) {
        self.tempo = if bpm.is_finite() { bpm.clamp(20.0, 400.0) } else { 110.0 };
    }

    pub fn set_master(&mut self, volume: f64) {
        self.master.set(volume.clamp(0.0, 1.0));
    }

    pub fn set_muted(&mut self, track: usize, muted: bool) {
        if let Some(t) = self.tracks.get_mut(track) {
            t.muted = muted;
        }
    }

    /// Plays a note by hand; velocity 0 releases it.
    pub fn note(&mut self, track: usize, pitch: u8, velocity: u8) {
        if let Some(t) = self.tracks.get_mut(track) {
            if velocity > 0 {
                t.instrument.note_on(pitch, velocity);
            } else {
                t.instrument.note_off(pitch);
            }
        }
    }

    pub fn set_param(&mut self, track: usize, owner: usize, param: usize, value: f64) {
        if let Some(t) = self.tracks.get_mut(track) {
            t.instrument.set(owner, param, value, false);
        }
    }

    pub fn set_sample(&mut self, track: usize, block: usize, sample: Sample) {
        if let Some(b) = self.tracks.get_mut(track).and_then(|t| t.instrument.blocks.get_mut(block)) {
            b.set_sample(Arc::new(sample));
        }
    }

    /// Loudest sample of a track since the last call.
    pub fn take_peak(&mut self, track: usize) -> f64 {
        self.tracks.get_mut(track).map_or(0.0, |t| std::mem::take(&mut t.peak))
    }

    pub fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        let mut done = 0;
        while done < left.len() {
            let mut n = (left.len() - done).min(CHUNK);
            if self.playing {
                while self.playing && self.wait < 1e-6 {
                    self.on_tick();
                    self.wait += 60.0 / self.tempo * 4.0 / TICKS_PER_BAR as f64 * self.sr;
                }
                n = n.min((self.wait - 1e-6).ceil() as usize);
                self.wait -= n as f64;
            }
            let mut mix = [0.0; CHUNK];
            for t in &mut self.tracks {
                t.peak = t.peak.max(t.instrument.process(&mut mix[..n]));
            }
            for (i, x) in mix[..n].iter().enumerate() {
                let y = ((x * self.master.next()).clamp(-1.0, 1.0) * CENTER) as f32;
                left[done + i] = y;
                right[done + i] = y;
            }
            done += n;
        }
    }

    fn on_tick(&mut self) {
        for i in (0..self.pending.len()).rev() {
            self.pending[i].ticks -= 1;
            if self.pending[i].ticks <= 0 {
                let p = self.pending.swap_remove(i);
                self.tracks[p.track].instrument.note_off(p.pitch);
            }
        }

        if self.mode == Mode::Loop {
            let length = self.tracks.iter().map(|t| t.patterns[t.current].ticks).max();
            self.tick %= length.unwrap_or(TICKS_PER_BAR);
        } else if self.tick >= self.last_bar * TICKS_PER_BAR {
            if self.mode == Mode::Once {
                self.stop();
                return;
            }
            self.tick = self.start_bar * TICKS_PER_BAR;
        }

        let (bar, tick) = (self.tick / TICKS_PER_BAR, self.tick % TICKS_PER_BAR);
        for (index, t) in self.tracks.iter_mut().enumerate() {
            let (pattern, at) = if self.mode == Mode::Loop {
                (t.current, self.tick % t.patterns[t.current].ticks)
            } else {
                for lane in &t.lanes {
                    let value = lane.at(self.tick as f64 / TICKS_PER_BAR as f64);
                    t.instrument.set(lane.owner, lane.param, value, false);
                }
                match t.arrangement[bar as usize] {
                    Some((pattern, offset)) => (pattern, offset + tick),
                    None => continue,
                }
            };
            if t.muted {
                continue;
            }
            for note in t.patterns[pattern].notes.iter().filter(|n| n.start == at) {
                t.instrument.note_on(note.pitch, note.velocity);
                self.pending.push(Pending { ticks: note.length, track: index, pitch: note.pitch });
            }
        }
        self.position = self.tick;
        self.tick += 1;
    }
}

fn add_lanes(lanes: &mut Vec<Lane>, owner: usize, params: &[params::Param], file: &Lanes) {
    for (label, points) in file {
        let mut points: Vec<(f64, f64)> =
            points.iter().filter_map(|(bar, v)| Some((bar.parse().ok()?, *v))).collect();
        points.sort_by(|a, b| a.0.total_cmp(&b.0));
        if let (Some(param), false) = (index_of(params, label), points.is_empty()) {
            lanes.push(Lane { owner, param, points });
        }
    }
}
