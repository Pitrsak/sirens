/** Editing a list of blocks or visual layers in the panel: the same for both. */

import type { Kind } from "./catalog";
import { popupMenu, type Sidebar } from "./ui";

interface Item {
  enabled: boolean;
  values: Record<string, number>;
}

interface Options<T extends Item> {
  items: T[];
  catalog: Kind[];
  kind(item: T): Kind;
  add(name: string): T;
  addLabel: string;
  emptyHint: string;
  /** A slider moved. */
  changed(): void;
  /** The list changed: also build the panel again. */
  rebuilt(): void;
  /** Extra button and text of one item (Load of the Sampler). */
  load?(item: T): { onclick: () => void; note: string } | null;
}

export function stackEditor<T extends Item>(panel: Sidebar, o: Options<T>) {
  const move = (index: number, step: number) => {
    const { items } = o;
    if (!items[index + step]) return;
    [items[index], items[index + step]] = [items[index + step], items[index]];
    o.rebuilt();
  };
  o.items.forEach((item, i) => {
    const { name, params } = o.kind(item);
    const load = o.load?.(item) ?? null;
    panel.group(item.enabled ? name : `${name} (off)`,
      load && ["Load", load.onclick],
      [item.enabled ? "Off" : "On", () => {
        item.enabled = !item.enabled;
        o.rebuilt();
      }],
      ["Up", () => move(i, -1)],
      ["Down", () => move(i, 1)],
      ["Remove", () => {
        o.items.splice(i, 1);
        o.rebuilt();
      }]);
    if (load) panel.note(load.note);
    panel.params(params, item.values, o.changed);
  });
  if (!o.items.length) panel.note(o.emptyHint);
  const names = o.catalog.flatMap((kind, i) =>
    i > 0 && o.catalog[i - 1].source !== kind.source ? [null, kind.name] : [kind.name]);
  const button = panel.button(o.addLabel, () =>
    popupMenu(button, names, (name) => {
      o.items.push(o.add(name));
      o.rebuilt();
    }));
}
