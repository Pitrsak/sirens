/** One RGB light driven by the music, sent over Art-Net by the server. */

import type { Values } from "./song";

export class Light {
  sending = false;
  ip = "127.0.0.1";
  status = "";
  error = false;
  private color = [0, 0, 0];
  private busy = false;

  /** Bass lights red, middles green, highs blue. */
  update(bands: number[], values: Values) {
    const keep = values.Smoothing;
    this.color = this.color.map((old, i) => keep * old + (1 - keep) * bands[i]);
    this.send(values);
  }

  rgb(values: Values): number[] {
    return this.color.map((c) => Math.round(c * values.Brightness * 255));
  }

  private show(status: string, error = false) {
    this.status = status;
    this.error = error;
  }

  private send(values: Values) {
    if (!this.sending) return this.show("Not sending. Start sending to drive a real light.");
    if (this.busy) return; // the last one is still on its way
    this.busy = true;
    const universe = Math.round(values.Universe);
    const { ip } = this;
    fetch("api/light", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ip, universe, address: Math.round(values.Address), rgb: this.rgb(values) }),
    })
      .then(async (r) => (r.ok ? this.show(`Sending to ${ip}, universe ${universe}.`) : this.show(await r.text(), true)))
      .catch(() => this.show("Cannot send: the server does not answer.", true))
      .finally(() => (this.busy = false));
  }
}
