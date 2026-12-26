//! The song file (JSON), the same format the Python app saves.
//! Unknown keys are ignored and missing ones get defaults, so files from any version load.

use serde::Deserialize;
use std::collections::HashMap;

/// In a whole note. Divisible by every grid (16, 12, 24 and 48 steps in a whole note) and every beat (up to 16ths).
pub const TICKS_PER_WHOLE: i64 = 48;

pub type Lanes = HashMap<String, HashMap<String, f64>>; // slider -> bar -> value

#[derive(Deserialize)]
#[serde(default)]
pub struct SongFile {
    pub tempo: f64,
    /// The time signature: 7 and 8 = bars of seven eighth notes.
    pub beats: i64,
    pub unit: i64,
    pub bars: f64,
    pub tracks: Vec<TrackFile>,
}

impl Default for SongFile {
    fn default() -> Self {
        SongFile { tempo: 110.0, beats: 4, unit: 4, bars: 32.0, tracks: Vec::new() }
    }
}

/// One track. In an update (see `Engine::sync`) the sound and the notes are optional:
/// what is missing stays as it is.
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct TrackFile {
    /// Tells tracks apart between updates. Files have none: they count from 1.
    pub id: u32,
    pub muted: bool,
    pub mix: Option<MixFile>,
    pub current: Option<String>,
    // sound
    pub instrument: Option<HashMap<String, f64>>,
    pub automation: Lanes,
    pub blocks: Option<Vec<BlockFile>>,
    // notes
    pub patterns: Option<HashMap<String, PatternFile>>,
    pub arrangement: Option<HashMap<String, String>>,
}

/// The channel of a track in the mixer.
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct MixFile {
    pub values: HashMap<String, f64>,
    pub automation: Lanes,
    pub solo: bool,
    /// The id of the track whose notes turn this one down; 0 = none.
    pub duck_by: u32,
}

#[derive(Deserialize)]
#[serde(default)]
pub struct BlockFile {
    /// Like the track id; never 0, that is the instrument itself.
    pub id: u32,
    pub block: String,
    pub values: HashMap<String, f64>,
    pub enabled: bool,
    pub automation: Lanes,
}

impl Default for BlockFile {
    fn default() -> Self {
        BlockFile {
            id: 0,
            block: String::new(),
            values: HashMap::new(),
            enabled: true,
            automation: HashMap::new(),
        }
    }
}

#[derive(Deserialize)]
#[serde(default)]
pub struct PatternFile {
    pub bars: i64,
    pub grid: i64,
    pub notes: Vec<Vec<f64>>, // [step, pitch, length] or [step, pitch, length, velocity]
}

impl Default for PatternFile {
    fn default() -> Self {
        PatternFile { bars: 1, grid: 16, notes: Vec::new() }
    }
}

/// A note in player ticks.
#[derive(Clone, Copy)]
pub struct Note {
    pub start: i64,
    pub length: i64,
    pub pitch: u8,
    pub velocity: u8,
}

pub struct Pattern {
    pub bars: i64,
    pub notes: Vec<Note>,
}

impl Pattern {
    pub fn load(file: &PatternFile) -> Pattern {
        let grid = if file.grid > 0 && TICKS_PER_WHOLE % file.grid == 0 { file.grid } else { 16 };
        let step = TICKS_PER_WHOLE / grid;
        let notes = file.notes.iter().filter(|n| n.len() >= 3).map(|n| Note {
            start: n[0] as i64 * step,
            pitch: n[1].clamp(0.0, 127.0) as u8,
            length: (n[2] as i64).max(1) * step,
            velocity: n.get(3).copied().unwrap_or(100.0).clamp(1.0, 127.0) as u8,
        });
        Pattern { bars: file.bars.clamp(1, 64), notes: notes.collect() }
    }
}

/// Automation of one slider: (bar, value) points in time order.
pub struct Lane {
    /// 0 = the instrument itself, otherwise a block id. Not used for the mixer.
    pub owner: u32,
    pub param: usize,
    pub points: Vec<(f64, f64)>,
}

impl Lane {
    /// Value at a place in the song (in bars): straight lines between points, flat outside.
    pub fn at(&self, bar: f64) -> f64 {
        let next = self.points.partition_point(|p| p.0 <= bar);
        if next == 0 {
            return self.points[0].1;
        }
        let (x0, y0) = self.points[next - 1];
        match self.points.get(next) {
            Some(&(x1, y1)) => y0 + (y1 - y0) * (bar - x0) / (x1 - x0),
            None => y0,
        }
    }
}
