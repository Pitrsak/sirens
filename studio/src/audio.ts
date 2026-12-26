/** The page's connection to the sound engine on the audio thread. */

import type { Sample } from "./engine";
import type { ExportJob, ExportMessage } from "./export";
import { loadSample } from "./files";
import type { Command, Status } from "./messages";
import type { Song, Track } from "./song";
import workletUrl from "./worklet.ts?worker&url";

const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));

export class Audio {
  onstatus: (status: Status) => void = () => {};
  /** Sound before the master volume, so the graphs work even when it is turned down. */
  readonly analyser: AnalyserNode;
  private sent = new Map<number, { sound: string; notes: string }>();
  private samples = new Map<number, string>();

  private constructor(
    private context: AudioContext,
    private node: AudioWorkletNode,
    private wasm: ArrayBuffer,
  ) {
    this.analyser = new AnalyserNode(context, { fftSize: 2048 });
    node.connect(context.destination, 0);
    node.connect(this.analyser, 1);
    node.port.onmessage = (event: MessageEvent<Status>) => this.onstatus(event.data);
    // iPhone: play even when the side switch is set to silent
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = "playback";
  }

  static async start(): Promise<Audio> {
    if (!window.isSecureContext) {
      throw new Error("Browsers allow sound like this only on a secure address: https:// or localhost.");
    }
    const response = await fetch("engine.wasm");
    if (!response.ok) throw new Error("The sound engine did not load.");
    const wasm = await response.arrayBuffer();
    const context = new AudioContext({ latencyHint: "interactive" });
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, "sirens", {
      numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [2, 1], processorOptions: { wasm },
    });
    return new Audio(context, node, wasm);
  }

  /** Browsers keep sound off until the first click or key press. */
  wake() {
    if (this.context.state !== "running") void this.context.resume();
  }

  /**
   * What the speakers played at `time` (of `performance.now()`), on the clock of the audio context. The sound
   * leaves the speakers later than it is computed, and that is what people play along with.
   */
  heardAt(time: number): number {
    const { context } = this;
    const now = performance.now();
    const { contextTime = 0, performanceTime = 0 } = context.getOutputTimestamp?.() ?? {};
    let heard = contextTime + (now - performanceTime) / 1000;
    // some browsers give no usable answer
    if (!performanceTime || heard > context.currentTime + 0.02 || heard < context.currentTime - 1) {
      heard = context.currentTime - (context.outputLatency || context.baseLatency || 0);
    }
    return heard + (time - now) / 1000;
  }

  send(command: Command) {
    this.node.port.postMessage(command);
  }

  /** Brings the engine up to date with the song. Sends only what changed; playback goes on. */
  sync(song: Song) {
    const before = this.sent;
    this.sent = new Map();
    const tracks = song.tracks.map((track) => {
      const { id, muted, mix, current, instrument, automation, blocks, patterns, arrangement } = track;
      const old = before.get(id);
      const now = {
        sound: JSON.stringify([instrument, automation, blocks]),
        notes: JSON.stringify([patterns, arrangement]),
      };
      this.sent.set(id, now);
      return {
        id, muted, mix, current,
        ...(now.sound !== old?.sound && { instrument, automation, blocks }),
        ...(now.notes !== old?.notes && { patterns, arrangement }),
      };
    });
    const { tempo, beats, unit, bars } = song;
    this.send({ type: "sync", json: encode({ tempo, beats, unit, bars, tracks }), tracks: tracks.length });
    this.sendSamples(song.tracks);
  }

  /** Gives Sampler blocks their sound files. */
  private sendSamples(tracks: Track[]) {
    const before = this.samples;
    this.samples = new Map();
    for (const { track, block, file } of samplers(tracks)) {
      this.samples.set(block, file);
      if (before.get(block) === file) continue;
      void loadSample(file).then((sound) => {
        if (sound && this.samples.get(block) === file) this.send({ type: "sample", sample: { track, block, ...sound } });
      });
    }
  }

  /** Renders the song to a WAV in the background. */
  async export(song: Song, volume: number, signal: AbortSignal, progress: (seconds: number) => void): Promise<Blob> {
    const samples: Sample[] = [];
    for (const { track, block, file } of samplers(song.tracks)) {
      const sound = await loadSample(file);
      if (sound) samples.push({ track, block, ...sound });
    }
    signal.throwIfAborted();
    const worker = new Worker(new URL("./export.ts", import.meta.url), { type: "module" });
    return new Promise<Blob>((resolve, reject) => {
      signal.onabort = () => reject(signal.reason);
      worker.onmessage = ({ data }: MessageEvent<ExportMessage>) => {
        if (data instanceof Blob) resolve(data);
        else progress(data);
      };
      worker.onerror = (event) => reject(new Error(event.message || "The export failed."));
      worker.postMessage({ wasm: this.wasm, json: encode(song), samples, volume } satisfies ExportJob);
    }).finally(() => worker.terminate());
  }
}

function samplers(tracks: Track[]) {
  return tracks.flatMap((track) =>
    track.blocks.flatMap(({ id, extra }) => (extra.file ? [{ track: track.id, block: id, file: extra.file }] : [])));
}
