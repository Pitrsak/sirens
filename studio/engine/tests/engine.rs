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
    let first = x.iter().position(|v| *v != 0.0).unwrap() - Engine::LATENCY;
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
        r#"{"beats":0,"unit":0,"tracks":[{}]}"#,
        r#"{"beats":-9000000000,"tracks":[{}]}"#,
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

// --- time signatures ---

/// Where sounds begin, in samples: the first loud sample after 50 ms of silence.
fn onsets(x: &[f32]) -> Vec<usize> {
    let (mut found, mut quiet) = (Vec::new(), usize::MAX / 2);
    for (i, v) in x.iter().enumerate() {
        if v.abs() > 0.001 {
            if quiet > 2400 {
                found.push(i);
            }
            quiet = 0;
        } else {
            quiet += 1;
        }
    }
    found
}

/// At 120 BPM: "A" is one bar with a note on the first beat, "B" two bars with one on the first beat of the second.
fn waltz(beats: &str, arrangement: &str) -> String {
    format!(r#"{{"tempo":120,{beats}"tracks":[{{"instrument":{{"Attack":0.001,"Release":0.01}},"blocks":[{OSC}],
        "patterns":{{"A":{{"notes":[[0,69,1,127]]}},"B":{{"bars":2,"notes":[[12,69,1,127]]}}}},
        "arrangement":{{{arrangement}}}}}]}}"#)
}

fn assert_onsets(x: &[f32], seconds: &[f64]) {
    let found = onsets(x);
    assert_eq!(found.len(), seconds.len(), "{found:?}");
    for (at, s) in found.iter().zip(seconds) {
        assert!((*at as f64 - s * SR).abs() < 200.0, "{found:?}");
    }
}

#[test]
fn a_waltz_has_three_beats_in_a_bar() {
    let mut e = load(&waltz(r#""beats":3,"#, ""));
    e.play(Mode::Loop, 0);
    assert_onsets(&render(&mut e, 5 * 48000, 128), &[0.0, 1.5, 3.0, 4.5]);
    // files without a time signature are in 4/4
    let mut e = load(&waltz("", ""));
    e.play(Mode::Loop, 0);
    assert_onsets(&render(&mut e, 5 * 48000, 128), &[0.0, 2.0, 4.0]);
}

#[test]
fn the_timeline_follows_the_time_signature() {
    let json = waltz(r#""beats":3,"#, r#""0":"A","1":"B","2":"B","3":"A""#);
    let mut e = load(&json);
    e.play(Mode::Once, 0);
    assert_onsets(&render(&mut e, 7 * 48000, 128), &[0.0, 3.0, 4.5]);
    assert!(!e.playing());
    e.play(Mode::Song, 2); // starts at a bar number
    assert_onsets(&render(&mut e, 48000, 128), &[0.0]);
}

#[test]
fn the_count_in_has_as_many_clicks_as_the_bar_has_beats() {
    for beats in [3, 4, 5] {
        let mut e = load(&format!(r#"{{"tempo":120,"beats":{beats},"tracks":[{{}}]}}"#));
        e.count_in(1);
        let clicks: Vec<_> = (0..beats).map(|b| b as f64 * 0.5).collect();
        assert_onsets(&render(&mut e, 6 * 48000, 128), &clicks);
    }
}

#[test]
fn beats_can_be_other_notes_than_quarters() {
    // the tempo counts quarter notes: at 120 BPM an eighth is 0.25 s
    for (beats, unit, bar) in [(7, 8, 1.75), (12, 8, 3.0), (9, 8, 2.25), (3, 2, 3.0), (5, 16, 0.625), (4, 9, 2.0)] {
        let mut e = load(&waltz(&format!(r#""beats":{beats},"unit":{unit},"#), r#""0":"A","1":"A""#));
        e.play(Mode::Once, 0);
        assert_onsets(&render(&mut e, 7 * 48000, 128), &[0.0, bar]);
        assert!(!e.playing());
    }
    let mut e = load(r#"{"tempo":120,"beats":7,"unit":8,"tracks":[{}]}"#);
    e.count_in(1);
    assert_onsets(&render(&mut e, 4 * 48000, 128), &[0.0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5]);
}

#[test]
fn another_time_signature_while_playing_keeps_the_bar_and_beat() {
    let [three, four] = [3, 4].map(|b| waltz(&format!(r#""beats":{b},"#), r#""0":"A","5":"A""#));
    let mut e = load(&four);
    e.play(Mode::Song, 2);
    render(&mut e, 36000, 128); // 0.75 s = a beat and a half
    assert!((e.position() - (2.0 * 48.0 + 18.0)).abs() < 0.01);
    e.sync(three.as_bytes()).unwrap();
    assert!((e.position() - (2.0 * 36.0 + 18.0)).abs() < 0.01);
    render(&mut e, 24000, 128);
    e.sync(four.as_bytes()).unwrap();
    render(&mut e, 24000, 128); // 3.5 beats in, which a waltz does not have
    assert!((e.position() - (2.0 * 48.0 + 42.0)).abs() < 0.01);
    e.sync(three.as_bytes()).unwrap();
    render(&mut e, 480, 128);
    assert!(e.playing() && e.position() >= 3.0 * 36.0 - 1.0 && e.position() < 3.0 * 36.0 + 1.0);
}

// --- many tracks and patterns ---

/// Tracks that hold one note for the first bar; `mix` is the mixer of each.
fn band(mixes: &[&str]) -> String {
    let tracks: Vec<_> = mixes.iter().map(|mix| format!(
        r#"{{"instrument":{{"Attack":0.001,"Sustain":1,"Volume":0.2}},"blocks":[{OSC}],
        "patterns":{{"A":{{"notes":[[0,69,16,127]]}}}},"arrangement":{{"0":"A"}},{mix}}}"#)).collect();
    format!(r#"{{"tempo":120,"tracks":[{}]}}"#, tracks.join(","))
}

/// Plays the song from the start: left and right.
fn stereo(json: &str, samples: usize) -> [Vec<f32>; 2] {
    let mut e = load(json);
    e.set_master(1.0);
    let (mut l, mut r, mut dry) = (vec![0.0; 4800], vec![0.0; 4800], vec![0.0; 4800]);
    e.process(&mut l, &mut r, &mut dry); // the volume settles
    e.play(Mode::Once, 0);
    let (mut l, mut r, mut dry) = (vec![0.0; samples], vec![0.0; samples], vec![0.0; samples]);
    e.process(&mut l, &mut r, &mut dry);
    [l, r]
}

#[test]
fn a_song_can_have_many_tracks() {
    let mut mixes = vec![r#""muted":true"#; 40];
    let [silent, _] = stereo(&band(&mixes), 24000);
    assert_eq!(peak(&silent), 0.0);
    mixes[39] = r#""muted":false"#;
    let [x, _] = stereo(&band(&mixes), 24000);
    assert!(peak(&x) > 0.03, "the 40th track is silent");
}

#[test]
fn patterns_behind_h_play_and_keep_their_place() {
    let json = |patterns: &str| format!(
        r#"{{"tempo":120,"tracks":[{{"id":1,"blocks":[{OSC}],"current":"AB","patterns":{{{patterns}}},"arrangement":{{"0":"AB"}}}}]}}"#);
    let long = r#""AB":{"bars":16,"notes":[[240,60,8]]}"#; // a note in the last bar
    let mut e = load(&json(long));
    e.play(Mode::Loop, 0);
    let x = render(&mut e, 32 * 48000, 128);
    assert_eq!(peak(&x[..30 * 48000]), 0.0);
    assert!(peak(&x[30 * 48000..]) > 0.01);
    // others appear in front of it and it is still the one being edited
    e.sync(json(&format!(r#""A":{{"notes":[]}},"B":{{"notes":[]}},{long}"#)).as_bytes()).unwrap();
    e.play(Mode::Loop, 0);
    assert!(peak(&render(&mut e, 32 * 48000, 128)[30 * 48000..]) > 0.01);
}

// --- the mixer ---

#[test]
fn volume_and_pan() {
    let [l, r] = stereo(&band(&[r#""mix":{}"#]), 24000);
    let middle = peak(&l);
    assert_eq!(l, r);
    let [l, r] = stereo(&band(&[r#""mix":{"values":{"Volume":-6.0206}}"#]), 24000);
    assert!((peak(&l) / middle - 0.5).abs() < 0.001 && l == r);
    let [l, r] = stereo(&band(&[r#""mix":{"values":{"Pan":-100}}"#]), 24000);
    assert!((peak(&l) / middle - 2f32.sqrt()).abs() < 0.001 && peak(&r) < 1e-6);
    let [l, r] = stereo(&band(&[r#""mix":{"values":{"Volume":-48}}"#]), 24000);
    assert!(peak(&l) == 0.0 && peak(&r) == 0.0);
}

#[test]
fn solo_silences_the_others() {
    let left = r#""mix":{"values":{"Pan":-100}}"#;
    let right = r#""mix":{"values":{"Pan":100},"solo":true}"#;
    let [l, r] = stereo(&band(&[left, right]), 24000);
    assert!(peak(&l) < 1e-6 && peak(&r) > 0.03);
}

#[test]
fn mute_and_solo_while_playing_do_not_click() {
    let mut e = load(&band(&[r#""id":1"#]));
    e.play(Mode::Loop, 0);
    let usual = jump(&render(&mut e, 24000, 128)[4800..]);
    for muted in [true, false] {
        e.sync(format!(r#"{{"tempo":120,"tracks":[{{"id":1,"muted":{muted}}}]}}"#).as_bytes()).unwrap();
        let x = render(&mut e, 9600, 128);
        assert!(jump(&x) < 1.5 * usual, "{} > {usual}", jump(&x));
        assert_eq!(peak(&x[4800..]) == 0.0, muted);
    }
}

#[test]
fn a_track_ducks_when_another_plays() {
    let kick = r#""muted":true"#; // also a silent one
    let [plain, _] = stereo(&band(&[kick, r#""mix":{}"#]), 48000);
    let [x, _] = stereo(&band(&[kick, r#""mix":{"duck_by":1,"values":{"Duck":1,"Recover":0.5}}"#]), 48000);
    let part = |x: &[f32], from: f64| peak(&x[(from * SR) as usize..][..2400]);
    assert!(part(&x, 0.01) < 0.05 * part(&plain, 0.01));
    let halfway = part(&x, 0.23) / part(&plain, 0.23);
    assert!((0.3..0.7).contains(&halfway), "{halfway}");
    assert_eq!(part(&x, 0.8), part(&plain, 0.8));
}

#[test]
fn the_mixer_can_be_automated() {
    let mix = r#""mix":{"automation":{"Pan":{"0":-100,"1":100}}}"#;
    let [l, r] = stereo(&band(&[mix]), 90000);
    assert!(peak(&l[2400..7200]) > 5.0 * peak(&r[2400..7200]));
    assert!(peak(&r[84000..]) > 3.0 * peak(&l[84000..]));
}

#[test]
fn the_limiter_keeps_loud_songs_clean_and_quiet_ones_untouched() {
    let quiet = band(&[r#""mix":{}"#]);
    let [one, _] = stereo(&quiet, 48000);
    let many = vec![r#""mix":{"values":{"Volume":6}}"#; 20]; // 40 times as loud
    let [x, _] = stereo(&band(&many), 48000);
    assert!(peak(&one) < 0.3);
    let loudest = peak(&x);
    assert!((0.9..0.967).contains(&loudest), "{loudest}");
    // the same shape, only the size differs: nothing is cut off
    let (a, b) = (&one[24000..43200], &x[24000..43200]);
    let scale = peak(b) / peak(a);
    let worst = a.iter().zip(b).fold(0f32, |m, (a, b)| m.max((a * scale - b).abs()));
    assert!(worst < 0.03, "bent by {worst}");
}

#[test]
fn levels_say_which_track_sounds() {
    let mut e = load(&band(&[r#""muted":true"#, r#""mix":{}"#]));
    e.play(Mode::Once, 0);
    render(&mut e, 4800, 128);
    assert!(e.take_level(0) == 0.0 && e.take_level(1) > 0.05 && e.take_level(1) == 0.0);
    assert_eq!(e.take_level(99), 0.0);
    assert_eq!(e.take_reduction(), 1.0);
}

/// Where a sound starts after silence, in samples.
fn starts(x: &[f32]) -> Vec<usize> {
    let mut last = -10000;
    let mut found = Vec::new();
    for (i, v) in x.iter().enumerate() {
        if v.abs() > 1e-3 {
            if i as i64 - last > 2000 {
                found.push(i - Engine::LATENCY);
            }
            last = i as i64;
        }
    }
    found
}

#[test]
fn counting_in_clicks_for_a_bar_and_then_plays() {
    let mut e = load(&song(OSC, "[[0,69,1,127]]"));
    e.count_in(1);
    let x = render(&mut e, 24000, 128);
    assert!((e.position() + 36.0).abs() < 0.01, "at {}", e.position());
    let rest = render(&mut e, 24000 * 6, 128);
    let near = |a: &[usize], b: &[usize]| a.len() == b.len() && a.iter().zip(b).all(|(a, b)| a.abs_diff(*b) < 40);
    let all = starts(&[x, rest].concat());
    // four clicks, then the note without them
    assert!(near(&all, &[0, 24000, 48000, 72000, 96000]), "{all:?}");
}

#[test]
fn the_metronome_clicks_only_when_on_and_only_in_the_speakers() {
    let mut e = load(&song(OSC, "[]"));
    e.play(Mode::Loop, 0);
    assert_eq!(peak(&render(&mut e, 96000, 128)), 0.0);
    e.set_click(true);
    let mut dry = vec![0.0; 96000];
    let (mut l, mut r) = (dry.clone(), dry.clone());
    e.process(&mut l, &mut r, &mut dry);
    assert_eq!(starts(&l).len(), 4);
    assert_eq!(peak(&dry), 0.0);
}

#[test]
fn the_position_is_exact() {
    let mut e = load(&song(OSC, "[]"));
    e.play(Mode::Loop, 0);
    for size in [128, 1000, 77, 48000] {
        let before = e.position();
        render(&mut e, size, 128);
        // 120 BPM: 24 ticks a second
        let moved = (e.position() - before).rem_euclid(48.0);
        assert!((moved - size as f64 / 2000.0).abs() < 1e-3, "{moved} after {size}");
    }
}
