//! The whole instrument rack of a song, its sequencer and the master output.

use crate::blocks::{Block, Sample};
use crate::dsp::Smooth;
use crate::instrument::Instrument;
use crate::params::{self, index_of};
use crate::song::{Lane, Lanes, Pattern, SongFile, TrackFile, MAX_TRACKS, TICKS_PER_BAR};
use crate::{CHUNK, VOICES};
use std::sync::Arc;

const PATTERNS: &str = "ABCDEFGH";
const MAX_BARS: usize = 512;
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
    id: u32,
    instrument: Instrument,
    patterns: Vec<Pattern>,
    current: usize,
    arrangement: Vec<Option<(usize, i64)>>, // per bar: pattern and the tick inside it
    lanes: Vec<Lane>,
    muted: bool,
}

struct Pending {
    ticks: i64,
    track: u32,
    pitch: u8,
}

pub struct Engine {
    sr: f64,
    voices: usize,
    tracks: Vec<Track>,
    leaving: Vec<Instrument>, // removed tracks fading out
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
            leaving: Vec::new(),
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

    /// Starts over with a song file.
    pub fn load(&mut self, json: &[u8]) -> Result<(), String> {
        let file = serde_json::from_slice(json).map_err(|e| e.to_string())?;
        self.stop();
        self.tracks.clear();
        self.position = 0;
        self.update(file);
        Ok(())
    }

    /// Changes the song to match `json` without interrupting what plays. Tracks and blocks
    /// are matched by id; those in the engine but not in `json` go away.
    pub fn sync(&mut self, json: &[u8]) -> Result<(), String> {
        self.update(serde_json::from_slice(json).map_err(|e| e.to_string())?);
        Ok(())
    }

    fn update(&mut self, file: SongFile) {
        self.set_tempo(file.tempo);
        let automating = self.playing && self.mode != Mode::Loop;
        let mut old = std::mem::take(&mut self.tracks);
        for (i, t) in file.tracks.iter().take(MAX_TRACKS).enumerate() {
            let id = if t.id > 0 { t.id } else { i as u32 + 1 };
            let mut track = match old.iter().position(|o| o.id == id) {
                Some(at) => old.swap_remove(at),
                None => Track::new(id, Instrument::new(self.sr, self.voices)),
            };
            track.update(t, self.sr, automating);
            self.tracks.push(track);
        }
        for mut track in old {
            track.instrument.leave();
            self.leaving.push(track.instrument);
        }
        let bars = file.bars.clamp(4.0, MAX_BARS as f64) as usize;
        let used = |t: &Track| t.arrangement.iter().take(bars).rposition(Option::is_some).map_or(0, |b| b + 1);
        self.last_bar = self.tracks.iter().map(used).max().unwrap_or(0).max(1) as i64;
    }

    pub fn play(&mut self, mode: Mode, bar: i64) {
        self.stop();
        self.mode = mode;
        self.start_bar = bar;
        self.tick = if mode == Mode::Loop { 0 } else { self.first_tick() };
        self.wait = 0.0;
        self.playing = true;
    }

    /// Where the song starts, and starts again after its end.
    pub fn set_start(&mut self, bar: i64) {
        self.start_bar = bar;
    }

    fn first_tick(&self) -> i64 {
        if (0..self.last_bar).contains(&self.start_bar) { self.start_bar * TICKS_PER_BAR } else { 0 }
    }

    pub fn stop(&mut self) {
        self.playing = false;
        for p in std::mem::take(&mut self.pending) {
            self.note(p.track, p.pitch, 0);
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

    /// Plays a note by hand; velocity 0 releases it.
    pub fn note(&mut self, track: u32, pitch: u8, velocity: u8) {
        if let Some(t) = self.tracks.iter_mut().find(|t| t.id == track) {
            if velocity > 0 {
                t.instrument.note_on(pitch, velocity);
            } else {
                t.instrument.note_off(pitch);
            }
        }
    }

    pub fn set_sample(&mut self, track: u32, block: u32, sample: Sample) {
        let track = self.tracks.iter_mut().find(|t| t.id == track);
        if let Some(b) = track.and_then(|t| t.instrument.block(block)) {
            b.set_sample(Arc::new(sample));
        }
    }

    /// The next samples. `dry` is the sound before the master volume, for the graphs and visuals.
    pub fn process(&mut self, left: &mut [f32], right: &mut [f32], dry: &mut [f32]) {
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
                t.instrument.process(&mut mix[..n]);
            }
            self.leaving.retain_mut(|instrument| {
                instrument.process(&mut mix[..n]);
                !instrument.gone()
            });
            for (i, x) in mix[..n].iter().enumerate() {
                let y = ((x * self.master.next()).clamp(-1.0, 1.0) * CENTER) as f32;
                left[done + i] = y;
                right[done + i] = y;
                dry[done + i] = *x as f32;
            }
            done += n;
        }
    }

    fn on_tick(&mut self) {
        for i in (0..self.pending.len()).rev() {
            self.pending[i].ticks -= 1;
            if self.pending[i].ticks <= 0 {
                let p = self.pending.swap_remove(i);
                self.note(p.track, p.pitch, 0);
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
            self.tick = self.first_tick();
        }

        let (bar, tick) = (self.tick / TICKS_PER_BAR, self.tick % TICKS_PER_BAR);
        for t in &mut self.tracks {
            let (pattern, at) = if self.mode == Mode::Loop {
                (t.current, self.tick % t.patterns[t.current].ticks)
            } else {
                for lane in &t.lanes {
                    let value = lane.at(self.tick as f64 / TICKS_PER_BAR as f64);
                    t.instrument.set(lane.owner, lane.param, value, false);
                }
                match t.arrangement.get(bar as usize).copied().flatten() {
                    Some((pattern, offset)) => (pattern, offset + tick),
                    None => continue,
                }
            };
            if t.muted {
                continue;
            }
            for note in t.patterns[pattern].notes.iter().filter(|n| n.start == at) {
                t.instrument.note_on(note.pitch, note.velocity);
                self.pending.push(Pending { ticks: note.length, track: t.id, pitch: note.pitch });
            }
        }
        self.position = self.tick;
        self.tick += 1;
    }
}

impl Track {
    fn new(id: u32, instrument: Instrument) -> Self {
        Track {
            id,
            instrument,
            patterns: PATTERNS.chars().map(|_| Pattern::load(&Default::default())).collect(),
            current: 0,
            arrangement: Vec::new(),
            lanes: Vec::new(),
            muted: false,
        }
    }

    /// `automating`: the timeline is moving sliders right now, leave those alone.
    fn update(&mut self, file: &TrackFile, sr: f64, automating: bool) {
        self.muted = file.muted;
        if let Some(name) = &file.current {
            self.current = pattern_index(name).unwrap_or(0);
        }
        if file.instrument.is_some() || file.blocks.is_some() {
            self.update_sound(file, sr, automating);
        }
        if file.patterns.is_some() || file.arrangement.is_some() {
            self.update_notes(file);
        }
    }

    fn update_sound(&mut self, file: &TrackFile, sr: f64, automating: bool) {
        self.lanes.clear();
        let now = self.instrument.quiet();
        add_lanes(&mut self.lanes, 0, &params::INSTRUMENT, &file.automation);
        let (mut order, mut new) = (Vec::new(), Vec::new());
        for (i, item) in file.blocks.iter().flatten().enumerate() {
            let id = if item.id > 0 { item.id } else { i as u32 + 1 };
            // A block switched on again starts fresh, without echoes from before.
            if !self.instrument.keeps(id, item.enabled) {
                let Some(mut block) = Block::new(id, &item.block, sr) else { continue };
                for (label, value) in &item.values {
                    if let Some(p) = index_of(block.params, label) {
                        block.set(p, *value, true);
                    }
                }
                if let Some(sample) = self.instrument.block(id).and_then(|b| b.sample()) {
                    block.set_sample(sample);
                }
                add_lanes(&mut self.lanes, id, block.params, &item.automation);
                new.push(block);
            } else if let Some(block) = self.instrument.block(id) {
                add_lanes(&mut self.lanes, id, block.params, &item.automation);
                for (label, value) in &item.values {
                    let Some(p) = index_of(block.params, label) else { continue };
                    if !(automating && self.lanes.iter().any(|l| l.owner == id && l.param == p)) {
                        block.set(p, *value, now);
                    }
                }
            }
            order.push((id, item.enabled));
        }
        for (label, value) in file.instrument.iter().flatten() {
            let Some(p) = index_of(&params::INSTRUMENT, label) else { continue };
            if !(automating && self.lanes.iter().any(|l| l.owner == 0 && l.param == p)) {
                self.instrument.set(0, p, *value, now);
            }
        }
        self.instrument.rewire(order, new);
    }

    fn update_notes(&mut self, file: &TrackFile) {
        let empty = Default::default();
        let find = |c: char| file.patterns.as_ref()?.get(c.encode_utf8(&mut [0; 4]) as &str);
        self.patterns = PATTERNS.chars().map(|c| Pattern::load(find(c).unwrap_or(&empty))).collect();
        // Bars in a row with the same pattern play it on: its 2nd bar, 3rd bar, ...
        self.arrangement.clear();
        let Some(file) = &file.arrangement else { return };
        for bar in 0..MAX_BARS {
            let here = file.get(&bar.to_string()).and_then(|name| pattern_index(name));
            self.arrangement.push(here.map(|p| match self.arrangement.last() {
                Some(Some((q, offset))) if *q == p => (p, (offset + TICKS_PER_BAR) % self.patterns[p].ticks),
                _ => (p, 0),
            }));
        }
    }
}

fn pattern_index(name: &str) -> Option<usize> {
    if name.len() == 1 { PATTERNS.find(name) } else { None }
}

fn add_lanes(lanes: &mut Vec<Lane>, owner: u32, params: &[params::Param], file: &Lanes) {
    for (label, points) in file {
        let mut points: Vec<(f64, f64)> =
            points.iter().filter_map(|(bar, v)| Some((bar.parse().ok()?, *v))).collect();
        points.sort_by(|a, b| a.0.total_cmp(&b.0));
        if let (Some(param), false) = (index_of(params, label), points.is_empty()) {
            lanes.push(Lane { owner, param, points });
        }
    }
}
