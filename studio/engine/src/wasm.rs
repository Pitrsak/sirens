//! Plain C interface for the browser. One engine per WebAssembly instance.
//!
//! Song files and samples go in through memory from `alloc`; audio comes out at
//! `output(channel)`, at most `CHUNK` samples per `process` call.

use crate::blocks::Sample;
use crate::{Engine, Mode, CHUNK};

static mut ENGINE: Option<Engine> = None;
static mut OUT: [[f32; CHUNK]; 3] = [[0.0; CHUNK]; 3]; // left, right, dry

fn engine() -> &'static mut Engine {
    // SAFETY: a WebAssembly instance has a single thread and no call here re-enters another.
    unsafe { (*std::ptr::addr_of_mut!(ENGINE)).get_or_insert_with(|| Engine::new(48000.0)) }
}

#[no_mangle]
pub extern "C" fn init(sample_rate: f64) {
    unsafe { *std::ptr::addr_of_mut!(ENGINE) = Some(Engine::new(sample_rate)) }
}

/// Memory for `bytes` bytes, aligned for f32. Whoever receives the pointer frees it.
#[no_mangle]
pub extern "C" fn alloc(bytes: usize) -> *mut u8 {
    Box::into_raw(vec![0u32; bytes.div_ceil(4)].into_boxed_slice()) as *mut u8
}

/// Takes back memory from `alloc`.
unsafe fn take(ptr: *mut u8, bytes: usize) -> Box<[u32]> {
    let words = std::ptr::slice_from_raw_parts_mut(ptr as *mut u32, bytes.div_ceil(4));
    Box::from_raw(words)
}

/// Starts over with a song from `alloc` memory and frees it. Returns 1 on success.
#[no_mangle]
pub unsafe extern "C" fn load(ptr: *mut u8, bytes: usize) -> i32 {
    let memory = take(ptr, bytes);
    engine().load(std::slice::from_raw_parts(memory.as_ptr() as *const u8, bytes)).is_ok() as i32
}

/// Like `load`, but changes the song while it plays (see `Engine::sync`).
#[no_mangle]
pub unsafe extern "C" fn sync(ptr: *mut u8, bytes: usize) -> i32 {
    let memory = take(ptr, bytes);
    engine().sync(std::slice::from_raw_parts(memory.as_ptr() as *const u8, bytes)).is_ok() as i32
}

/// Gives a sampler block its sound: `count` f32 values from `alloc` memory, which is freed.
#[no_mangle]
pub unsafe extern "C" fn set_sample(track: u32, block: u32, ptr: *mut u8, count: usize, rate: f64) {
    let data = take(ptr, count * 4).iter().map(|w| f32::from_bits(*w)).collect();
    engine().set_sample(track, block, Sample { data, rate });
}

/// Where `process` puts its samples: 0 = left, 1 = right, 2 = before the master volume.
#[no_mangle]
pub extern "C" fn output(channel: usize) -> *const f32 {
    (std::ptr::addr_of!(OUT) as *const f32).wrapping_add(channel.min(2) * CHUNK)
}

#[no_mangle]
pub extern "C" fn process(n: usize) {
    let [l, r, dry] = unsafe { &mut *std::ptr::addr_of_mut!(OUT) };
    let n = n.min(CHUNK);
    engine().process(&mut l[..n], &mut r[..n], &mut dry[..n]);
}

/// Mode: 0 = loop patterns, 1 = song over and over, 2 = song once.
#[no_mangle]
pub extern "C" fn play(mode: i32, bar: i32) {
    let mode = match mode {
        0 => Mode::Loop,
        1 => Mode::Song,
        _ => Mode::Once,
    };
    engine().play(mode, bar as i64);
}

#[no_mangle]
pub extern "C" fn stop() {
    engine().stop();
}

#[no_mangle]
pub extern "C" fn playing() -> i32 {
    engine().playing() as i32
}

#[no_mangle]
pub extern "C" fn position() -> i32 {
    engine().position() as i32
}

#[no_mangle]
pub extern "C" fn set_start(bar: i32) {
    engine().set_start(bar as i64);
}

#[no_mangle]
pub extern "C" fn note(track: u32, pitch: i32, velocity: i32) {
    engine().note(track, pitch.clamp(0, 127) as u8, velocity.clamp(0, 127) as u8);
}

#[no_mangle]
pub extern "C" fn set_master(volume: f64) {
    engine().set_master(volume);
}
