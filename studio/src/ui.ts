/** Building blocks of the page: elements, sliders, buttons and the panel on the right. */

import { fromUnit, toUnit, type Param } from "./catalog";
import { PALETTES, paletteOf, swatch } from "./palettes";

/** A finger instead of a mouse: no wheel, no right button, no keyboard. */
export const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;

type Child = Node | string | null | undefined | false;

/** Creates an element: h("div", { class: "box", onclick }, "text", child) */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === "class") el.className = value as string;
    else if (name.includes("-") || name === "role") el.setAttribute(name, String(value));
    else (el as unknown as Record<string, unknown>)[name] = value;
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

interface DragHandlers {
  /** Start of a press. `tap`: a finger that touched and left without moving. False = not interested. */
  down(x: number, y: number, tap: boolean): boolean | void;
  move?(x: number, y: number): void;
  up?(): void;
  /** Right mouse button, or a finger held in place. */
  second?(x: number, y: number): void;
  /** Up and down is for this element too, not for scrolling the page. */
  vertical?: boolean;
}

/**
 * Press and drag with a mouse, pen or finger. A finger may just be scrolling the page, so nothing
 * happens until it moves sideways or lifts.
 */
export function drag(el: HTMLElement, on: DragHandlers) {
  let waiting: { x: number; y: number; hold: number } | null = null;
  let active = false;
  let pointer = -1;
  const place = (e: PointerEvent | MouseEvent): [number, number] => {
    const box = el.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const forget = () => {
    if (waiting) clearTimeout(waiting.hold);
    waiting = null;
  };
  const start = (x: number, y: number, tap: boolean) => {
    active = on.down(x, y, tap) !== false;
  };
  const finish = () => {
    forget();
    pointer = -1;
    if (active) on.up?.();
    active = false;
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || pointer !== -1) return;
    pointer = e.pointerId;
    el.setPointerCapture(e.pointerId);
    const [x, y] = place(e);
    if (e.pointerType !== "touch") return start(x, y, false);
    const hold = window.setTimeout(() => {
      if (on.second) {
        waiting = null;
        on.second(x, y);
      }
    }, 500);
    waiting = { x, y, hold };
  });
  el.addEventListener("pointermove", (e) => {
    if (e.pointerId !== pointer) return;
    const [x, y] = place(e);
    if (waiting) {
      const from = waiting;
      const [dx, dy] = [Math.abs(x - from.x), Math.abs(y - from.y)];
      if (Math.max(dx, dy) < 6) return;
      forget();
      if (dy >= dx && !on.vertical) return; // scrolling the page
      start(from.x, from.y, false);
    }
    if (active) on.move?.(x, y);
  });
  el.addEventListener("pointerup", (e) => {
    if (e.pointerId !== pointer) return;
    if (waiting) {
      const { x, y } = waiting;
      forget();
      start(x, y, true);
    }
    finish();
  });
  el.addEventListener("pointercancel", (e) => e.pointerId === pointer && finish());
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if ((e as PointerEvent).pointerType !== "touch") on.second?.(...place(e));
  });
}

/** Turns wheel movement into whole steps: mice send big jumps, touchpads many tiny ones. */
export function wheelSteps(size: number, onstep: (steps: number) => void) {
  let sum = 0;
  return (delta: number) => {
    if (Math.abs(delta) >= size) sum = Math.sign(delta) * size;
    else sum += delta;
    const steps = Math.trunc(sum / size);
    if (steps) {
      sum -= steps * size;
      onstep(steps);
    }
  };
}

// --- small parts ---

export const caption = (text: string) => h("div", { class: "caption" }, text);

/** Buttons do not take the focus from the mouse, so Space keeps meaning play and stop. */
const button = (kind: string, label: string, onclick: () => void) =>
  h("button", { class: kind, type: "button", onclick, onmousedown: (e: Event) => e.preventDefault() }, label);

export const pill = (label: string, onclick: () => void, primary = false) =>
  button(primary ? "pill primary" : "pill", label, onclick);
export const option = (label: string, onclick: () => void) => button("option", label, onclick);
export const textButton = (label: string, onclick: () => void) => button("text", label, onclick);

/** The curved arrow of Undo, mirrored for Redo. */
export function arrowButton(redo: boolean, onclick: () => void, title: string) {
  const el = button("arrow", "", onclick);
  el.title = title;
  el.setAttribute("aria-label", title);
  el.innerHTML = `<svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2"
    ${redo ? 'transform="scale(-1 1)"' : ""}><path d="M8 11H16A4.5 4.5 0 0 1 16 20H12M11.5 7.5L8 11L11.5 14.5"/></svg>`;
  return el;
}

function formatValue(value: number, { lo, hi, step = 0 }: Param): string {
  if (step && Number.isInteger(step)) return value.toFixed(0);
  const span = hi - lo;
  return value.toFixed(span >= 200 ? 0 : span >= 20 ? 1 : span >= 1 ? 2 : 3);
}

/** When the panel was last scrolled: the wheel must not start turning a slider that slides under the mouse. */
let scrolledAt = 0;

/** A control whose value can also change from elsewhere. */
export type Control = HTMLElement & { show(value: number): void };

/**
 * A dark bar whose filled part is the value, and a box with the number.
 * Drag or click = set, wheel = 1 % of the range, double click = default, click the number = type it.
 */
export function slider(param: Param, initial: number, onchange: (value: number) => void): Control {
  let value = initial;
  const fill = h("div", { class: "fill" });
  const bar = h("div", { class: "bar", role: "slider", tabIndex: 0, "aria-label": param.label,
    "aria-valuemin": param.lo, "aria-valuemax": param.hi }, fill, h("span", {}, param.label));
  const number = h("button", { class: "number", type: "button", "aria-label": `${param.label}: type a value` });
  const el = h("div", { class: "slider" }, bar, number, h("span", { class: "unit" }, param.unit ?? ""));

  const show = () => {
    fill.style.width = `${toUnit(param, value) * 100}%`;
    number.textContent = formatValue(value, param);
    bar.setAttribute("aria-valuenow", String(value));
  };
  const set = (next: number) => {
    const { lo, hi, step } = param;
    const stepped = step ? lo + Math.round((next - lo) / step) * step : next;
    value = Math.min(hi, Math.max(lo, stepped));
    show();
    onchange(value);
  };
  const nudge = (steps: number) => {
    if (param.step) set(value + Math.sign(steps) * Math.max(param.step, Math.round((param.hi - param.lo) / 100 / param.step) * param.step));
    else set(fromUnit(param, toUnit(param, value) + steps * 0.01));
  };
  const fromMouse = (x: number) => set(fromUnit(param, x / bar.clientWidth));
  drag(bar, { down: fromMouse, move: fromMouse });
  bar.addEventListener("dblclick", () => set(param.def));
  bar.addEventListener("keydown", (e) => {
    const steps = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!steps) return;
    e.preventDefault();
    nudge(steps);
  });
  const wheel = wheelSteps(30, (steps) => nudge(-steps));
  el.addEventListener("wheel", (e) => {
    if (performance.now() - scrolledAt < 300 || e.ctrlKey) return;
    e.preventDefault();
    wheel(e.deltaY);
  }, { passive: false });

  number.onclick = () => {
    const input = h("input", { class: "number", value: formatValue(value, param), inputMode: "decimal" });
    const finish = (commit: boolean) => {
      input.onblur = null;
      const typed = parseFloat(input.value.replace(",", "."));
      input.replaceWith(number);
      if (commit && Number.isFinite(typed)) set(typed);
    };
    input.onblur = () => finish(true);
    input.onkeydown = (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    };
    number.replaceWith(input);
    input.focus();
    input.select();
  };
  show();
  return Object.assign(el, {
    show(next: number) {
      if (next === value) return;
      value = next;
      show();
    },
  });
}

/** A label and a row of buttons, exactly one of them chosen. */
export function choiceRow(label: string, options: string[], index: number, onchange: (index: number) => void) {
  const long = options.some((o) => o.length > 60 / options.length);
  const row = h("div", { class: long ? "options long" : "options", role: "radiogroup", "aria-label": label });
  const pick = (chosen: number) =>
    [...row.children].forEach((b, i) => b.setAttribute("aria-checked", String(i === chosen)));
  options.forEach((option, i) => {
    const b = button("option", option, () => {
      pick(i);
      onchange(i);
    });
    b.setAttribute("role", "radio");
    row.append(b);
  });
  pick(index);
  return h("div", { class: "choice" }, h("span", {}, label), row);
}

/** A menu under a button; `null` draws a line. */
export function popupMenu(anchor: HTMLElement, items: (string | null)[], onpick: (item: string) => void) {
  popup(anchor, (close) => items.map((item) =>
    item === null ? h("hr") : button("item", item, () => {
      close();
      onpick(item);
    })));
}

/** All colour palettes under a button. */
function paletteMenu(anchor: HTMLElement, chosen: number, onpick: (index: number) => void) {
  popup(anchor, (close) => PALETTES.map((palette, i) => {
    const el = button("swatch", "", () => {
      close();
      onpick(i);
    });
    el.style.background = swatch(palette);
    el.title = palette.name;
    el.setAttribute("aria-label", palette.name);
    if (i === chosen) el.setAttribute("aria-current", "true");
    return el;
  }), "menu swatches");
}

function popup(anchor: HTMLElement, items: (close: () => void) => HTMLElement[], kind = "menu") {
  const close = () => {
    menu.remove();
    removeEventListener("pointerdown", outside, true);
    removeEventListener("keydown", escape, true);
  };
  const outside = (e: Event) => !menu.contains(e.target as Node) && close();
  const escape = (e: KeyboardEvent) => e.key === "Escape" && close();
  const menu = h("div", { class: kind, role: "menu" }, ...items(close));
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  const { offsetHeight: height, offsetWidth: width } = menu;
  menu.style.left = `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(box.bottom, innerHeight - height - 8))}px`;
  addEventListener("pointerdown", outside, true);
  addEventListener("keydown", escape, true);
}

// --- the panel on the right ---

type Action = [label: string, onclick: () => void];

/** Groups with a heading; in them sliders and other controls, each with a short explanation. */
export class Sidebar {
  readonly el = h("aside", { class: "sidebar" });
  private readonly fixed = h("div", { class: "fixed" });
  private readonly scroll = h("div", { class: "scroll" });
  private area = this.scroll;

  /** `fixed` fills the part at the top that does not scroll. */
  constructor(fixed?: (panel: Sidebar) => void) {
    if (fixed) {
      this.area = this.fixed;
      fixed(this);
      this.area = this.scroll;
      this.el.append(this.fixed);
    }
    this.el.append(this.scroll);
    this.scroll.addEventListener("scroll", () => (scrolledAt = performance.now()), { passive: true });
  }

  /** Builds the scrolling part again, at the same scroll position. */
  rebuild(build: () => void) {
    const top = this.scroll.scrollTop;
    this.scroll.replaceChildren();
    build();
    this.scroll.scrollTop = top;
  }

  group(title: string, ...actions: (Action | false | null)[]) {
    const buttons = actions.filter((a): a is Action => !!a).map(([label, onclick]) => textButton(label, onclick));
    this.area.append(h("div", { class: "group" }, caption(title), ...buttons));
  }

  private control(el: HTMLElement, help?: string) {
    this.area.append(el);
    if (help) this.area.append(h("p", { class: "help" }, help));
  }

  slider(param: Param, value: number, onchange: (value: number) => void): Control {
    const el = slider(param, value, onchange);
    this.control(el, param.help);
    return el;
  }

  /** Any number of buttons in rows, one of them chosen, and a + at the end. */
  chips(label: string, options: string[], index: number, onpick: (index: number) => void, onadd: () => void) {
    const chip = (text: string, onclick: () => void, role: string, title: string) => {
      const el = button("option", text, onclick);
      el.title = title;
      el.setAttribute("role", role);
      return el;
    };
    const row = h("div", { class: "chips", role: "radiogroup", "aria-label": label }, ...options.map((option, i) => {
      const el = chip(option, () => onpick(i), "radio", option);
      el.setAttribute("aria-checked", String(i === index));
      return el;
    }), chip("+", onadd, "button", `Add ${label.toLowerCase()}`));
    this.area.append(row);
  }

  choice(label: string, options: string[], index: number, onchange: (index: number) => void, help?: string) {
    this.control(choiceRow(label, options, index, onchange), help);
  }

  /** Controls for all `params`, reading from and writing to `values`. */
  params(params: Param[], values: Record<string, number>, onchange: () => void) {
    for (const p of params) {
      const set = (value: number) => {
        values[p.label] = value;
        onchange();
      };
      if (p.palette) this.palette(p.label, values[p.label], set);
      else if (p.choices && p.choices.length > 6) this.dropdown(p.label, p.choices, Math.round(values[p.label]), set, p.help);
      else if (p.choices) this.choice(p.label, p.choices, Math.round(values[p.label]), set, p.help);
      else this.slider(p, values[p.label], set);
    }
  }

  button(label: string, onclick: () => void): HTMLButtonElement {
    return this.buttons([label, onclick])[0];
  }

  /** Next to each other. */
  buttons(...actions: Action[]): HTMLButtonElement[] {
    const row = actions.map(([label, onclick]) => pill(label, onclick));
    this.area.append(h("div", { class: "button" }, ...row));
    return row;
  }

  /** The colours of the palette; a click opens all of them. */
  palette(label: string, value: number, onchange: (index: number) => void) {
    let index = Math.round(value);
    const el = button("palette", "", () => paletteMenu(el, index, (picked) => {
      index = picked;
      show();
      onchange(picked);
    }));
    const show = () => {
      const palette = paletteOf(index);
      el.style.background = swatch(palette);
      el.title = palette.name;
      el.setAttribute("aria-label", `${label}: ${palette.name}`);
    };
    show();
    this.control(h("div", { class: "field" }, h("span", {}, label), el));
  }

  text(label: string, value: string, onchange: (text: string) => void, help?: string) {
    const input = h("input", { value, spellcheck: false, autocomplete: "off", oninput: () => onchange(input.value.trim()) });
    this.control(h("label", { class: "field" }, h("span", {}, label), input), help);
  }

  dropdown(label: string, options: string[], index: number, onchange: (index: number) => void, help?: string) {
    const select = h("select", {}, ...options.map((o) => h("option", {}, o)));
    select.selectedIndex = index;
    select.onchange = () => {
      select.blur();
      onchange(select.selectedIndex);
    };
    this.control(h("label", { class: "field" }, h("span", {}, label), select), help);
  }

  note(text: string): HTMLElement {
    const el = h("p", { class: "note" }, text);
    this.area.append(el);
    return el;
  }
}
