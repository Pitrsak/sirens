//! Sirens sound engine: instruments built from blocks, plus the song sequencer.
//!
//! The same code runs in the browser (WebAssembly, see `wasm.rs`) and natively.
//! It has no dependencies on audio hardware: call [`Engine::process`] for samples.
//!
//! Each block reproduces the behaviour of the pyo object used by the Python app,
//! so existing song files keep their sound (checked by `studio/tools/compare.py`).

pub mod blocks;
pub mod dsp;
pub mod engine;
pub mod instrument;
pub mod mixer;
pub mod params;
pub mod song;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use engine::{Engine, Mode};

/// Longest stretch of samples computed at once. Notes and automation split chunks,
/// so events land on the exact sample regardless of this size.
pub const CHUNK: usize = 128;
/// Notes one instrument can play at once.
pub const VOICES: usize = 8;

pub type Buf = [f64; CHUNK];
