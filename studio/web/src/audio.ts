/** The page's connection to the audio thread. */

import type { ExportJob, ExportResult } from "./export";
import type { Command, Status } from "./messages";
import workletUrl from "./worklet.ts?worker&url";

export class Audio {
  readonly analyser: AnalyserNode;
  onstatus: (status: Status) => void = () => {};

  private constructor(
    private context: AudioContext,
    private node: AudioWorkletNode,
    private wasm: ArrayBuffer,
  ) {
    this.analyser = new AnalyserNode(context, { fftSize: 2048, smoothingTimeConstant: 0.7 });
    node.connect(this.analyser).connect(context.destination);
    node.port.onmessage = (event: MessageEvent<Status>) => this.onstatus(event.data);
  }

  static async start(): Promise<Audio> {
    if (!window.isSecureContext) throw new Error("Sound needs a secure address (https:// or localhost).");
    const response = await fetch("engine.wasm");
    if (!response.ok) throw new Error("The sound engine did not load.");
    const wasm = await response.arrayBuffer();
    const context = new AudioContext({ latencyHint: "interactive" });
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, "sirens", {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { wasm },
    });
    return new Audio(context, node, wasm);
  }

  /** Browsers keep sound off until the first click or key press. */
  wake() {
    if (this.context.state !== "running") void this.context.resume();
  }

  send(command: Command) {
    this.node.port.postMessage(command);
  }

  /** Time from a key press to the sound, as far as the browser knows (ms). */
  get latency(): number {
    return (this.context.baseLatency + (this.context.outputLatency || 0)) * 1000;
  }

  exportWav(job: Omit<ExportJob, "wasm">): Promise<ExportResult> {
    const worker = new Worker(new URL("./export.ts", import.meta.url), { type: "module" });
    return new Promise<ExportResult>((resolve) => {
      worker.onmessage = (event: MessageEvent<ExportResult>) => resolve(event.data);
      worker.onerror = (event) => resolve({ error: event.message || "The export failed." });
      worker.postMessage({ ...job, wasm: this.wasm } satisfies ExportJob);
    }).finally(() => worker.terminate());
  }
}
