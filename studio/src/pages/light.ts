/** Light tab: a real RGB light driven by the sound. */

import { LIGHT } from "../catalog";
import { LightView } from "../graphs";
import type { Light } from "../light";
import { app } from "../state";
import { Sidebar, h } from "../ui";

export function lightPage(light: Light) {
  const view = new LightView();
  const status = h("div", { class: "status" });
  const panel = new Sidebar();
  const el = h("main", {}, h("div", { class: "content" }, view.el, status), panel.el);

  function refresh() {
    panel.rebuild(() => {
      panel.group("Art-Net");
      panel.text("IP", light.ip, (ip) => (light.ip = ip), "Address of the Art-Net node or lighting console.");
      const button = panel.button(light.sending ? "Stop sending" : "Start sending", () => {
        light.sending = !light.sending;
        button.textContent = light.sending ? "Stop sending" : "Start sending";
      });
      panel.group("Light");
      panel.note("Bass lights red, middles green, highs blue.");
      panel.params(LIGHT, app.song.light, () => app.version++);
    });
  }

  function tick() {
    const { light: values } = app.song;
    view.show(light.rgb(values), Math.round(values.Address));
    status.textContent = light.status;
    status.classList.toggle("error", light.error);
  }

  return { el, refresh, tick };
}
