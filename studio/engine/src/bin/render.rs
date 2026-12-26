//! Renders a song to a 32-bit float WAV, faster than real time.
//!
//!     render SONG.json OUT.wav [--seconds N] [--tempo BPM] [--voices N] [--warmup N] [--rate HZ]
//!
//! Without --seconds the whole song plays once, plus 3 s for the last notes to fade.
//! --warmup records that many seconds of silence before the song starts (for comparisons).

use sirens_engine::{Engine, Mode};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let option = |name: &str| {
        let i = args.iter().position(|a| a == name)?;
        args.get(i + 1)?.parse::<f64>().ok()
    };
    let [song, out, ..] = &args[..] else {
        eprintln!("usage: render SONG.json OUT.wav [--seconds N] [--tempo BPM] [--voices N] [--warmup N] [--rate HZ]");
        std::process::exit(2);
    };
    let rate = option("--rate").unwrap_or(44100.0);
    let mut engine = Engine::new(rate);
    if let Some(v) = option("--voices") {
        engine.set_voices(v as usize);
    }
    engine.load(&std::fs::read(song).expect("cannot read the song")).expect("not a song file");
    if let Some(t) = option("--tempo") {
        engine.set_tempo(t);
    }

    let started = Instant::now();
    let mut samples = vec![0f32; (option("--warmup").unwrap_or(0.0) * rate) as usize];
    let (mut other, mut dry) = (samples.clone(), samples.clone());
    engine.process(&mut samples, &mut other, &mut dry);
    engine.play(Mode::Once, 0);
    // the engine is a little late, the file should not be
    let mut late = [[0f32; Engine::LATENCY]; 3];
    let [a, b, c] = &mut late;
    engine.process(a, b, c);
    let mut left = option("--seconds").map(|s| (s * rate) as usize);
    let mut tail = (3.0 * rate) as usize;
    let (mut l, mut r, mut dry) = ([0f32; 128], [0f32; 128], [0f32; 128]);
    loop {
        let n = left.unwrap_or(128).min(128);
        if n == 0 || (left.is_none() && tail == 0) {
            break;
        }
        engine.process(&mut l[..n], &mut r[..n], &mut dry[..n]);
        samples.extend_from_slice(&l[..n]);
        other.extend_from_slice(&r[..n]);
        if let Some(left) = &mut left {
            *left -= n;
        } else if !engine.playing() {
            tail = tail.saturating_sub(n);
        }
    }
    let took = started.elapsed().as_secs_f64();
    let length = samples.len() as f64 / rate;
    println!("{length:.1} s of audio in {took:.2} s ({:.0}x real time)", length / took);
    std::fs::write(out, wav(&samples, &other, rate as u32)).expect("cannot write the WAV");
}

fn wav(left: &[f32], right: &[f32], rate: u32) -> Vec<u8> {
    let bytes = (left.len() * 8) as u32;
    let mut w = Vec::with_capacity(44 + bytes as usize);
    w.extend(b"RIFF");
    w.extend((36 + bytes).to_le_bytes());
    w.extend(b"WAVEfmt ");
    w.extend(16u32.to_le_bytes());
    w.extend(3u16.to_le_bytes()); // float
    w.extend(2u16.to_le_bytes());
    w.extend(rate.to_le_bytes());
    w.extend((rate * 8).to_le_bytes());
    w.extend(8u16.to_le_bytes());
    w.extend(32u16.to_le_bytes());
    w.extend(b"data");
    w.extend(bytes.to_le_bytes());
    for (l, r) in left.iter().zip(right) {
        w.extend(l.to_le_bytes());
        w.extend(r.to_le_bytes());
    }
    w
}
