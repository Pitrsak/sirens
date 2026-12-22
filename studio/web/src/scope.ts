/** Oscilloscope over a spectrum. */

export function drawScope(canvas: HTMLCanvasElement, analyser: AnalyserNode) {
  const c = canvas.getContext("2d")!;
  const wave = new Float32Array(analyser.fftSize);
  const spectrum = new Float32Array(analyser.frequencyBinCount);
  const rate = analyser.context.sampleRate;

  const frame = () => {
    requestAnimationFrame(frame);
    const scale = devicePixelRatio;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
    }
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, width, height);

    // Spectrum, 30 Hz to 16 kHz on a logarithmic axis, -90 to 0 dB
    analyser.getFloatFrequencyData(spectrum);
    const bars = Math.floor(width / 6);
    c.fillStyle = "#2a2a2e";
    for (let i = 0; i < bars; i++) {
      const edge = (k: number) => (30 * (16000 / 30) ** (k / bars) * analyser.fftSize) / rate;
      const from = Math.floor(edge(i));
      const to = Math.max(from + 1, Math.floor(edge(i + 1)));
      let db = -Infinity;
      for (let k = from; k < to; k++) db = Math.max(db, spectrum[k]);
      const h = Math.min(1, Math.max(0, (db + 90) / 90)) * height;
      c.fillRect(i * 6, height - h, 4, h);
    }

    // Waveform from a rising zero crossing, so it stands still
    analyser.getFloatTimeDomainData(wave);
    const view = 1024;
    let start = 0;
    for (let i = 1; i < wave.length - view; i++) {
      if (wave[i - 1] < 0 && wave[i] >= 0) {
        start = i;
        break;
      }
    }
    c.strokeStyle = "#fff";
    c.lineWidth = 1.5;
    c.beginPath();
    for (let i = 0; i < view; i++) c.lineTo((i / (view - 1)) * width, height / 2 - wave[start + i] * height * 0.6);
    c.stroke();
  };
  frame();
}
