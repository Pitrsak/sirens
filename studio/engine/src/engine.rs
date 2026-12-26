//! The whole instrument rack of a song, its sequencer and the master output.

use crate::blocks::{Block, Sample};
use crate::dsp::Smooth;
use crate::instrument::Instrument;
use crate::mixer::{Channel, Limiter, Metronome};
use crate::params::{self, index_of};
use crate::song::{Lane, Lanes, MixFile, Pattern, SongFile, TrackFile, TICKS_PER_WHOLE};
use crate::{CHUNK, VOICES};
use std::sync::Arc;

const MAX_BARS: usize = 512;
const MAX_BEATS: i64 = 32;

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
    channel: Channel,
    names: Vec<String>, // of the patterns, sorted
    patterns: Vec<Pattern>,
    current_name: String,
    current: usize,
    arrangement: Vec<Option<(usize, i64)>>, // per bar: pattern and which of its bars
    lanes: Vec<Lane>,
    mix_lanes: Vec<Lane>,
    muted: bool,
    solo: bool,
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
    leaving: Vec<Track>, // removed tracks fading out
    tempo: f64,
    beat_ticks: i64,
    bar_ticks: i64,
    last_bar: i64,
    mode: Mode,
    playing: bool,
    start_bar: i64,
    tick: i64,
    position: f64, // where it stopped
    wait: f64,     // samples until the next tick
    pending: Vec<Pending>,
    master: Smooth,
    limiter: Limiter,
    metronome: Metronome,
    clicking: bool,
}

impl Engine {
    /// How many samples later the sound comes out (the limiter looks ahead).
    pub const LATENCY: usize = Limiter::AHEAD - 1;

    pub fn new(sample_rate: f64) -> Self {
        Engine {
            sr: sample_rate,
            voices: VOICES,
            tracks: Vec::new(),
            leaving: Vec::new(),
            tempo: 110.0,
            beat_ticks: TICKS_PER_WHOLE / 4,
            bar_ticks: TICKS_PER_WHOLE,
            last_bar: 1,
            mode: Mode::Song,
            playing: false,
            start_bar: 0,
            tick: 0,
            position: 0.0,
            wait: 0.0,
            pending: Vec::new(),
            master: Smooth::new(0.5, 0.05, sample_rate),
            limiter: Limiter::new(sample_rate),
            metronome: Metronome::new(sample_rate),
            clicking: false,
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
        self.position = 0.0;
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
        self.set_meter(file.beats, file.unit);
        let automating = self.playing && self.mode != Mode::Loop;
        let mut old = std::mem::take(&mut self.tracks);
        for (i, t) in file.tracks.iter().enumerate() {
            let id = if t.id > 0 { t.id } else { i as u32 + 1 };
            let mut track = match old.iter().position(|o| o.id == id) {
                Some(at) => old.swap_remove(at),
                None => Track::new(id, self.sr, self.voices),
            };
            track.update(t, self.sr, automating);
            self.tracks.push(track);
        }
        for mut track in old {
            track.instrument.leave();
            self.leaving.push(track);
        }
        let solo = self.tracks.iter().any(|t| t.solo);
        for t in &mut self.tracks {
            t.channel.open(if solo { t.solo } else { !t.muted }, t.instrument.quiet());
        }
        let bars = file.bars.clamp(4.0, MAX_BARS as f64) as usize;
        let used = |t: &Track| t.arrangement.iter().take(bars).rposition(Option::is_some).map_or(0, |b| b + 1);
        self.last_bar = self.tracks.iter().map(used).max().unwrap_or(0).max(1) as i64;
    }

    /// Another time signature. While playing it goes on from the same place in the same bar,
    /// or from the next bar when this one is over sooner now.
    fn set_meter(&mut self, beats: i64, unit: i64) {
        self.beat_ticks = TICKS_PER_WHOLE / if matches!(unit, 2 | 4 | 8 | 16) { unit } else { 4 };
        let ticks = beats.clamp(1, MAX_BEATS) * self.beat_ticks;
        if self.tick > 0 {
            let (bar, tick) = (self.tick / self.bar_ticks, self.tick % self.bar_ticks);
            self.tick = bar * ticks + tick.min(ticks);
        }
        self.bar_ticks = ticks;
    }

    pub fn play(&mut self, mode: Mode, bar: i64) {
        self.stop();
        self.mode = mode;
        self.start_bar = bar;
        self.tick = if mode == Mode::Loop { 0 } else { self.first_tick() };
        self.wait = 0.0;
        self.playing = true;
    }

    /// Plays the patterns after `bars` bars of clicks. The position is below 0 until then.
    pub fn count_in(&mut self, bars: i64) {
        self.play(Mode::Loop, 0);
        self.tick = -bars.clamp(0, 8) * self.bar_ticks;
    }

    /// A click on every beat while playing.
    pub fn set_click(&mut self, on: bool) {
        self.clicking = on;
    }

    /// Where the song starts, and starts again after its end.
    pub fn set_start(&mut self, bar: i64) {
        self.start_bar = bar;
    }

    fn first_tick(&self) -> i64 {
        if (0..self.last_bar).contains(&self.start_bar) { self.start_bar * self.bar_ticks } else { 0 }
    }

    pub fn stop(&mut self) {
        self.position = self.position();
        self.playing = false;
        for p in std::mem::take(&mut self.pending) {
            self.note(p.track, p.pitch, 0);
        }
    }

    pub fn playing(&self) -> bool {
        self.playing
    }

    /// Where the player is after the last sample, in ticks (12 per quarter note).
    pub fn position(&self) -> f64 {
        if self.playing { self.tick as f64 - self.wait / self.samples_per_tick() } else { self.position }
    }

    fn samples_per_tick(&self) -> f64 {
        60.0 / self.tempo * 4.0 / TICKS_PER_WHOLE as f64 * self.sr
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

    /// The loudest sample of a track (by its place in the song) since the last call.
    pub fn take_level(&mut self, index: usize) -> f64 {
        self.tracks.get_mut(index).map_or(0.0, |t| t.channel.take_level())
    }

    /// The loudest sample that went to the speakers since the last call.
    pub fn take_output(&mut self) -> f64 {
        self.limiter.take_level()
    }

    /// How far the limiter turned the sound down since the last call: 1 = not at all.
    pub fn take_reduction(&mut self) -> f64 {
        self.limiter.take_reduction()
    }

    /// Plays a note by hand; velocity 0 releases it.
    pub fn note(&mut self, track: u32, pitch: u8, velocity: u8) {
        if velocity > 0 {
            self.duck(track);
        }
        if let Some(t) = self.tracks.iter_mut().find(|t| t.id == track) {
            if velocity > 0 {
                t.instrument.note_on(pitch, velocity);
            } else {
                t.instrument.note_off(pitch);
            }
        }
    }

    /// A note starts in this track: those listening to it get quieter.
    fn duck(&mut self, by: u32) {
        for t in self.tracks.iter_mut().filter(|t| t.channel.duck_by == by) {
            t.channel.trigger();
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
                    self.wait += self.samples_per_tick();
                }
                n = n.min((self.wait - 1e-6).ceil() as usize);
                self.wait -= n as f64;
            }
            let [mut l, mut r, mut mono] = [[0.0; CHUNK]; 3];
            for t in self.tracks.iter_mut().chain(&mut self.leaving) {
                let mut sound = [0.0; CHUNK];
                t.instrument.process(&mut sound[..n]);
                t.channel.process(&mut sound[..n], [&mut l[..n], &mut r[..n], &mut mono[..n]]);
            }
            self.leaving.retain(|t| !t.instrument.gone());
            for i in 0..n {
                let volume = self.master.next();
                let click = self.metronome.next();
                let [a, b] = self.limiter.next([(l[i] + click) * volume, (r[i] + click) * volume]);
                left[done + i] = a as f32;
                right[done + i] = b as f32;
                dry[done + i] = mono[i] as f32;
            }
            done += n;
        }
    }

    fn on_tick(&mut self) {
        let bar_ticks = self.bar_ticks;
        for i in (0..self.pending.len()).rev() {
            self.pending[i].ticks -= 1;
            if self.pending[i].ticks <= 0 {
                let p = self.pending.swap_remove(i);
                self.note(p.track, p.pitch, 0);
            }
        }

        if self.tick < 0 {
            self.click();
            self.tick += 1;
            return;
        }
        if self.mode == Mode::Loop {
            let length = self.tracks.iter().map(|t| t.patterns[t.current].bars).max();
            self.tick %= length.unwrap_or(1) * bar_ticks;
        } else if self.tick >= self.last_bar * bar_ticks {
            if self.mode == Mode::Once {
                self.stop();
                return;
            }
            self.tick = self.first_tick();
        }
        if self.clicking {
            self.click();
        }

        let (bar, tick) = (self.tick / bar_ticks, self.tick % bar_ticks);
        let mut started = Vec::new();
        for t in &mut self.tracks {
            let (pattern, at) = if self.mode == Mode::Loop {
                (t.current, self.tick % (t.patterns[t.current].bars * bar_ticks))
            } else {
                let now = self.tick as f64 / bar_ticks as f64;
                for lane in &t.lanes {
                    t.instrument.set(lane.owner, lane.param, lane.at(now), false);
                }
                for lane in &t.mix_lanes {
                    t.channel.set(lane.param, lane.at(now), false);
                }
                match t.arrangement.get(bar as usize).copied().flatten() {
                    Some((pattern, nth)) => (pattern, nth * bar_ticks + tick),
                    None => continue,
                }
            };
            for note in t.patterns[pattern].notes.iter().filter(|n| n.start == at) {
                if started.last() != Some(&t.id) {
                    started.push(t.id);
                }
                t.instrument.note_on(note.pitch, note.velocity);
                self.pending.push(Pending { ticks: note.length, track: t.id, pitch: note.pitch });
            }
        }
        for id in started {
            self.duck(id);
        }
        self.tick += 1;
    }

    fn click(&mut self) {
        if self.tick % self.beat_ticks == 0 {
            self.metronome.click(self.tick % self.bar_ticks == 0);
        }
    }
}

impl Track {
    fn new(id: u32, sr: f64, voices: usize) -> Self {
        Track {
            id,
            instrument: Instrument::new(sr, voices),
            channel: Channel::new(sr),
            names: vec!["A".into()],
            patterns: vec![Pattern::load(&Default::default())],
            current_name: "A".into(),
            current: 0,
            arrangement: Vec::new(),
            lanes: Vec::new(),
            mix_lanes: Vec::new(),
            muted: false,
            solo: false,
        }
    }

    /// `automating`: the timeline is moving sliders right now, leave those alone.
    fn update(&mut self, file: &TrackFile, sr: f64, automating: bool) {
        self.muted = file.muted;
        if let Some(mix) = &file.mix {
            self.update_mix(mix, automating);
        }
        if file.instrument.is_some() || file.blocks.is_some() {
            self.update_sound(file, sr, automating);
        }
        if file.patterns.is_some() || file.arrangement.is_some() {
            self.update_notes(file);
        }
        if let Some(name) = &file.current {
            self.current_name.clone_from(name);
        }
        self.current = self.pattern_index(&self.current_name).unwrap_or(0);
    }

    fn update_mix(&mut self, file: &MixFile, automating: bool) {
        self.solo = file.solo;
        self.channel.duck_by = file.duck_by;
        self.mix_lanes.clear();
        add_lanes(&mut self.mix_lanes, 0, &params::MIX, &file.automation);
        let now = self.instrument.quiet();
        for (label, value) in &file.values {
            let Some(p) = index_of(&params::MIX, label) else { continue };
            if !(automating && self.mix_lanes.iter().any(|l| l.param == p)) {
                self.channel.set(p, *value, now);
            }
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
        let mut patterns: Vec<_> = file.patterns.iter().flatten().collect();
        patterns.sort_by(|a, b| a.0.cmp(b.0));
        self.names = patterns.iter().map(|(name, _)| name.to_string()).collect();
        self.patterns = patterns.iter().map(|(_, pattern)| Pattern::load(pattern)).collect();
        if self.patterns.is_empty() {
            self.names.push("A".into());
            self.patterns.push(Pattern::load(&Default::default()));
        }
        // Bars in a row with the same pattern play it on: its 2nd bar, 3rd bar, ...
        self.arrangement.clear();
        let Some(file) = &file.arrangement else { return };
        for bar in 0..MAX_BARS {
            let here = file.get(&bar.to_string()).and_then(|name| self.pattern_index(name));
            self.arrangement.push(here.map(|p| match self.arrangement.last() {
                Some(Some((q, nth))) if *q == p => (p, (nth + 1) % self.patterns[p].bars),
                _ => (p, 0),
            }));
        }
    }

    fn pattern_index(&self, name: &str) -> Option<usize> {
        self.names.binary_search_by(|n| n.as_str().cmp(name)).ok()
    }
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
