use sirens_engine::{Engine, Mode};

const SR: f64 = 48000.0;

fn load(json: &str) -> Engine {
    let mut e = Engine::new(SR);
    e.load(json.as_bytes()).unwrap();
    e
}

/// Renders in pieces of `size` samples.
fn render(e: &mut Engine, samples: usize, size: usize) -> Vec<f32> {
    let mut out = vec![0.0; samples];
    let (mut right, mut dry) = (vec![0.0; size], vec![0.0; size]);
    for piece in out.chunks_mut(size) {
        let n = piece.len();
        e.process(piece, &mut right[..n], &mut dry[..n]);
    }
    out
}

fn peak(x: &[f32]) -> f32 {
    x.iter().fold(0.0, |m, v| m.max(v.abs()))
}

fn song(blocks: &str, notes: &str) -> String {
    format!(
        r#"{{"tempo":120,"bars":8,"tracks":[{{"name":"t","instrument":{{"Attack":0.001,"Release":0.05}},
        "blocks":[{blocks}],"patterns":{{"A":{{"bars":1,"grid":16,"notes":{notes}}}}},"arrangement":{{"0":"A"}}}}]}}"#
    )
}

const OSC: &str = r#"{"block":"Oscillator","values":{"Wave":0,"Brightness":0}}"#;

#[test]
fn notes_start_on_the_exact_sample() {
    // step 4 of 16 at 120 BPM = 0.5 s
    let mut e = load(&song(OSC, "[[4,69,4,127]]"));
    e.play(Mode::Once, 0);
    let x = render(&mut e, 30000, 128);
    let first = x.iter().position(|v| *v != 0.0).unwrap();
    assert!((24000..24003).contains(&first), "started at {first}");
}

#[test]
fn output_does_not_depend_on_buffer_size() {
    let blocks = format!(r#"{OSC},{{"block":"Filter","values":{{"Envelope":0.5}}}},{{"block":"Delay"}},{{"block":"Reverb"}}"#);
    let json = song(&blocks, "[[0,60,3],[1,64,5],[6,67,2]]");
    let [a, b] = [128, 77].map(|size| {
        let mut e = load(&json);
        e.play(Mode::Once, 0);
        render(&mut e, 96000, size)
    });
    let worst = a.iter().zip(&b).fold(0f32, |m, (x, y)| m.max((x - y).abs()));
    assert!(worst < 1e-4, "difference {worst}");
}

#[test]
fn every_block_sounds_stays_finite_and_goes_silent() {
    for source in ["Oscillator", "Supersaw", "FM", "Additive", "Noise"] {
        for effect in ["Filter", "Distortion", "Bitcrush", "Chorus", "Delay", "Reverb"] {
            let mut e = load(&song(&format!(r#"{{"block":"{source}"}},{{"block":"{effect}"}}"#), "[[0,60,4],[0,64,4]]"));
            e.play(Mode::Once, 0);
            let x = render(&mut e, SR as usize * 20, 128);
            assert!(x.iter().all(|v| v.is_finite()), "{source} {effect}");
            assert!(peak(&x[..24000]) > 0.001, "{source} {effect} is silent");
            assert_eq!(peak(&x[x.len() - 4800..]), 0.0, "{source} {effect} never ends");
        }
    }
}

#[test]
fn filter_is_stable_at_its_extremes() {
    for mode in 0..3 {
        for q in [0.5, 10.0] {
            let filter = format!(r#"{{"block":"Noise"}},{{"block":"Filter","values":{{"Mode":{mode},"Cutoff":20000,"Resonance":{q},"Envelope":1,"Wobble":0.9}}}}"#);
            let mut e = load(&song(&filter, "[[0,60,16]]"));
            e.play(Mode::Once, 0);
            assert!(render(&mut e, 96000, 128).iter().all(|v| v.is_finite()));
        }
    }
}

#[test]
fn automation_moves_a_slider() {
    let json = r#"{"tempo":120,"bars":8,"tracks":[{"instrument":{"Volume":0},"automation":{"Volume":{"0":0,"2":1}},
        "blocks":[{"block":"Oscillator"}],"patterns":{"A":{"bars":2,"notes":[[0,60,32]]}},"arrangement":{"0":"A","1":"A"}}]}"#;
    let mut e = load(json);
    e.play(Mode::Once, 0);
    let x = render(&mut e, 4 * 48000, 128);
    let (early, middle, late) = (peak(&x[4800..9600]), peak(&x[93600..98400]), peak(&x[180000..184800]));
    assert!(early < 0.1 * late, "{early} {late}");
    assert!((middle / late - 0.53).abs() < 0.05, "{middle} {late}");
}

#[test]
fn once_stops_and_song_repeats() {
    let json = song(OSC, "[[0,60,2]]"); // one bar = 2 s
    let mut e = load(&json);
    e.play(Mode::Once, 0);
    render(&mut e, 120000, 128);
    assert!(!e.playing());
    e.play(Mode::Song, 0);
    let x = render(&mut e, 120000, 128);
    assert!(e.playing());
    assert!(peak(&x[96000..100000]) > 0.01);
}

#[test]
fn a_ninth_note_replaces_the_oldest() {
    let mut e = load(&song(OSC, "[]"));
    for pitch in 60..69 {
        e.note(1, pitch, 100);
    }
    assert!(peak(&render(&mut e, 4800, 128)) > 0.01);
    for pitch in 60..69 {
        e.note(1, pitch, 0);
    }
    assert_eq!(peak(&render(&mut e, 9600, 128)[4800..]), 0.0);
}

#[test]
fn odd_files_do_not_crash() {
    let mut e = Engine::new(SR);
    assert!(e.load(b"nonsense").is_err());
    for json in [
        "{}",
        r#"{"tempo":0,"bars":-3,"tracks":[{}]}"#,
        r#"{"tracks":[{"current":"Z","blocks":[{"block":"Unknown"},{"block":"Sampler"}],
            "patterns":{"A":{"bars":0,"grid":7,"notes":[[0],[0,900,-5,999]]}},"arrangement":{"x":"A","0":"Q","1":"A","9999":"A"}}]}"#,
    ] {
        e.load(json.as_bytes()).unwrap();
        for mode in [Mode::Loop, Mode::Song, Mode::Once] {
            e.play(mode, 99);
            render(&mut e, 48000, 128);
        }
    }
}

#[test]
fn a_block_with_a_missing_note_list_uses_default_settings() {
    let mut e = load(r#"{"tracks":[{"blocks":[{"block":"Oscillator"}]}]}"#);
    e.note(1, 60, 100);
    assert!(peak(&render(&mut e, 4800, 128)) > 0.01);
}

/// The largest step between neighbouring samples.
fn jump(x: &[f32]) -> f32 {
    x.windows(2).fold(0.0, |m, w| m.max((w[1] - w[0]).abs()))
}

fn live(blocks: &str) -> String {
    format!(r#"{{"tracks":[{{"id":7,"instrument":{{"Sustain":1}},"blocks":[{blocks}]}}]}}"#)
}

#[test]
fn edits_do_not_interrupt_or_click() {
    let osc = r#"{"id":3,"block":"Oscillator","values":{"Wave":0,"Brightness":0}}"#;
    let filter = r#"{"id":4,"block":"Filter","values":{"Mode":2,"Cutoff":9000}}"#;
    let mut e = Engine::new(SR);
    e.sync(live(osc).as_bytes()).unwrap();
    e.note(7, 69, 100);
    let before = render(&mut e, 24000, 128);
    let usual = jump(&before[12000..]);

    // an effect is added, the source moves below it, and it is switched off again
    for blocks in [
        format!("{osc},{filter}"),
        format!("{filter},{osc}"),
        format!("{filter},{}", osc.replace(r#""id":3"#, r#""id":3,"enabled":false"#)),
    ] {
        e.sync(live(&blocks).as_bytes()).unwrap();
        let x = render(&mut e, 12000, 128);
        assert!(jump(&x) < 2.0 * usual, "clicked: {} > {usual}", jump(&x));
    }
    assert_eq!(peak(&render(&mut e, 4800, 128)), 0.0, "switched off but sounding");

    // the held note is still there when the source comes back
    e.sync(live(osc).as_bytes()).unwrap();
    assert!(peak(&render(&mut e, 4800, 128)) > 0.05);
    // a removed track fades out
    e.sync(b"{}").unwrap();
    let x = render(&mut e, 4800, 128);
    assert!(jump(&x) < 2.0 * usual);
    assert_eq!(peak(&x[2400..]), 0.0);
}

#[test]
fn a_change_of_notes_keeps_playing_and_leaves_the_sound_alone() {
    let mut e = load(&song(OSC, "[[0,60,16]]"));
    e.play(Mode::Loop, 0);
    render(&mut e, 48000, 128);
    let tick = e.position();
    // no sound in the update: the oscillator must survive
    e.sync(br#"{"tempo":120,"tracks":[{"patterns":{"A":{"notes":[[8,72,8]]}}}]}"#).unwrap();
    assert!(e.playing() && e.position() == tick);
    render(&mut e, 4800, 128);
    assert!(peak(&render(&mut e, 24000, 128)) > 0.01);
    assert!(e.position() > tick);
}
