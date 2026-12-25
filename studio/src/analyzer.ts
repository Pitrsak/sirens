/** What the sound looks like: samples for the scope, spectrum and the strength of bands. */

const N = 2048;
const SCOPE_VIEW = 512;
const DB_FLOOR = -90;
const FALL_DB = 1.3; // how much a peak in the spectrum may fall in 1/30 s, so it does not flicker

const db = (amplitude: number) => 20 * Math.log10(Math.max(amplitude, 1e-9));
const unit = (level: number) => Math.min(1, Math.max(0, (level + 60) / 60));

export class Analyzer {
  sampleRate = 44100;
  readonly spectrum = new Float32Array(N / 2).fill(DB_FLOOR);
  private readonly samples = new Float32Array(N);
  private readonly re = new Float32Array(N);
  private readonly im = new Float32Array(N);
  // Hann window: fades the ends of the piece, sharp edges would blur the spectrum
  private readonly window = Float32Array.from({ length: N }, (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (N - 1)));

  /** Call once per frame; `steps` = its length in 1/30 s. */
  update(node: AnalyserNode, steps = 1) {
    this.sampleRate = node.context.sampleRate;
    node.getFloatTimeDomainData(this.samples);
    for (let n = 0; n < N; n++) this.re[n] = this.samples[n] * this.window[n];
    this.im.fill(0);
    fft(this.re, this.im);
    // a sine of amplitude A gives |X[k]| = A * sum(window) / 2
    const scale = 2 / ((N - 1) / 2);
    for (let k = 0; k < N / 2; k++) {
      const level = db(scale * Math.hypot(this.re[k], this.im[k]));
      this.spectrum[k] = Math.max(level, DB_FLOOR, this.spectrum[k] - FALL_DB * steps);
    }
  }

  frequency(k: number) {
    return (k * this.sampleRate) / N;
  }

  /** Starts where the wave crosses zero upwards, so the picture stands still. */
  scope(): Float32Array {
    const x = this.samples;
    let start = 0;
    for (let n = 1; n <= N - SCOPE_VIEW; n++) {
      if (x[n - 1] < 0 && x[n] >= 0) {
        start = n;
        break;
      }
    }
    return x.subarray(start, start + SCOPE_VIEW);
  }

  get scopeMs() {
    return (SCOPE_VIEW / this.sampleRate) * 1000;
  }

  /** The loudest sample (0 dB = the limit). */
  peakDb(): number {
    return db(this.samples.reduce((peak, x) => Math.max(peak, Math.abs(x)), 0));
  }

  /** Frequency of the strongest tone, or null in silence. */
  peakFrequency(): number | null {
    const s = this.spectrum;
    let k = 1;
    for (let i = 2; i < s.length - 1; i++) if (s[i] > s[k]) k = i;
    if (s[k] < -60) return null;
    // The real peak lies between two bins: the top of a parabola through three of them.
    const [a, b, c] = [s[k - 1], s[k], s[k + 1]];
    const bend = a - 2 * b + c;
    return this.frequency(k + (bend ? (0.5 * (a - c)) / bend : 0));
  }

  /** Loudness 0..1 at one frequency. */
  at(frequency: number): number {
    return unit(this.spectrum[Math.min(N / 2 - 1, Math.ceil((frequency * N) / this.sampleRate))]);
  }

  /** Loudness 0..1 of the bass, the middles and the highs. */
  bands(): [number, number, number] {
    return [this.band(20, 250), this.band(250, 2000), this.band(2000, 20000)];
  }

  private band(lo: number, hi: number): number {
    const bin = (hz: number) => Math.ceil((hz * N) / this.sampleRate);
    return unit(this.spectrum.subarray(bin(lo), bin(hi)).reduce((a, b) => Math.max(a, b), DB_FLOOR));
  }
}

/** In-place radix-2 FFT. */
function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const c = Math.cos((2 * Math.PI * k) / size);
      const s = -Math.sin((2 * Math.PI * k) / size);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}
