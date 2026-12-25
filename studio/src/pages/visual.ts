/** Visual tab: the picture made of layers. */

import type { Analyzer } from "../analyzer";
import { LAYERS, kindOf } from "../catalog";
import { Painter } from "../painter";
import { SCENE_NAMES, scene, surprise } from "../scenes";
import { newLayer, type Layer } from "../song";
import { stackEditor } from "../stack";
import { app } from "../state";
import { Sidebar, caption, h, popupMenu } from "../ui";

export function visualPage() {
  const canvas = h("canvas");
  const painter = new Painter(canvas);
  const stage = h("div", { class: "stage" }, canvas);
  const panel = new Sidebar((p) => {
    p.group("Visual");
    const [, scenes] = p.buttons(
      ["Fullscreen", () => void openFullscreen()],
      ["Scenes", () => popupMenu(scenes, SCENE_NAMES, (name) => show(scene(name)))],
      ["Surprise me", () => show(surprise())],
    );
  });
  const size = h("span");
  painter.onsize = (width, height) => (size.textContent = `${width} x ${height}`);
  const el = h("main", {}, h("div", { class: "content" }, h("div", { class: "frame" },
    h("header", {}, caption("Visual"), size), stage)), panel.el);

  /** Other layers instead of the present ones. Undo brings them back. */
  function show(layers: Layer[]) {
    app.song.visual = layers;
    app.version++;
    refresh();
  }

  /** On a second screen (projector) if there is one. iPhones have no real fullscreen: there it covers the page. */
  async function openFullscreen() {
    stage.classList.add("full");
    if (!stage.requestFullscreen) return;
    let screen: unknown;
    try {
      type Screens = { screens: unknown[]; currentScreen: unknown };
      const extended = (window.screen as { isExtended?: boolean }).isExtended;
      const details = (window as { getScreenDetails?: () => Promise<Screens> }).getScreenDetails;
      if (extended && details) {
        const { screens, currentScreen } = await details.call(window);
        screen = screens.find((s) => s !== currentScreen);
      }
    } catch {
      // not allowed to see the other screens: use this one
    }
    await stage.requestFullscreen({ navigationUI: "hide", screen } as FullscreenOptions).catch(() => {});
  }
  function closeFullscreen() {
    stage.classList.remove("full");
    if (document.fullscreenElement) void document.exitFullscreen();
  }
  stage.addEventListener("dblclick", closeFullscreen);
  addEventListener("keydown", (e) => e.key === "Escape" && stage.classList.contains("full") && closeFullscreen());
  document.addEventListener("fullscreenchange", () => !document.fullscreenElement && closeFullscreen());

  function refresh() {
    panel.rebuild(() => stackEditor(panel, {
      items: app.song.visual,
      catalog: LAYERS,
      kind: (layer) => kindOf(LAYERS, layer.layer),
      add: newLayer,
      addLabel: "Add layer",
      emptyHint: "Empty: the picture is black. Pick one of the Scenes, or add something that draws (Flow, Ink, Swarm, ...) " +
        "and effects below it. Put Feedback at the top for trails.",
      changed: () => app.version++,
      rebuilt: () => {
        app.version++;
        refresh();
      },
    }));
  }

  const tick = (analyzer: Analyzer, dt: number) => painter.render(app.song.visual, analyzer, dt);
  return { el, refresh, tick };
}
