/** Windows over the page: questions, messages, opening and saving. */

import { download, listFiles, pickFile, readFile, writeFile, type Folder } from "./files";
import { MAX_BEATS, UNITS, type Meter } from "./song";
import { caption, choiceRow, h, pill } from "./ui";

/** Shows a dialog; `build` gets a function that closes it with a result. Escape gives `cancelled`. */
function show<T>(cancelled: T, build: (close: (result: T) => void) => Node[]): Promise<T> {
  return new Promise((resolve) => {
    let result = cancelled;
    const dialog = h("dialog", { onclose: () => {
      dialog.remove();
      resolve(result);
    } });
    dialog.append(...build((value) => {
      result = value;
      dialog.close();
    }));
    document.body.append(dialog);
    dialog.showModal();
  });
}

const buttons = (...children: (Node | null)[]) => h("div", { class: "buttons" }, ...children);
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const message = (title: string, text: string) =>
  show(undefined, (close) => [caption(title), h("p", {}, text), buttons(pill("OK", () => close(undefined), true))]);

export const confirm = (title: string, text: string, action: string) =>
  show(false, (close) => [
    caption(title),
    h("p", {}, text),
    buttons(pill("Cancel", () => close(false)), pill(action, () => close(true), true)),
  ]);

/** Any time signature, starting from the one there is. Null = cancelled. */
export function askMeter(now: Meter): Promise<Meter | null> {
  let { unit } = now;
  const input = h("input", { type: "number", min: "1", max: String(MAX_BEATS), step: "1", value: String(now.beats) });
  return show<Meter | null>(null, (close) => {
    const done = () => input.reportValidity() && input.value && close({ beats: Number(input.value), unit });
    input.onkeydown = (e) => e.key === "Enter" && done();
    return [
      caption("Time signature"),
      h("label", { class: "field" }, h("span", {}, "Beats in a bar"), input),
      choiceRow("One beat is", UNITS.map((n) => `1/${n}`), UNITS.indexOf(unit), (i) => (unit = UNITS[i])),
      buttons(pill("Cancel", () => close(null)), pill("Use", done, true)),
    ];
  });
}

/** The files of a folder; subfolders become headings. */
async function fileList(folder: Folder, onpick: (name: string) => void): Promise<HTMLElement> {
  const list = h("div", { class: "files" });
  try {
    const names = await listFiles(folder);
    let heading = "";
    for (const name of names) {
      const parts = name.replace(/\.json$/, "").split("/");
      const file = parts.pop()!;
      if (parts.join("/") !== heading) {
        heading = parts.join("/");
        list.append(caption(heading));
      }
      list.append(h("button", { type: "button", onclick: () => onpick(name) }, file));
    }
    if (!names.length) list.append(h("p", { class: "help" }, "No files yet."));
  } catch (error) {
    list.append(h("p", { class: "help" }, `The files are not available: ${reason(error)}`));
  }
  return list;
}

export interface Opened {
  name: string;
  data: unknown;
}

/** Opens a JSON file from the project or from this device. Null = cancelled or unreadable. */
export async function openFile(title: string, folder: Folder): Promise<Opened | null> {
  let close: (text: Promise<[string, string]> | null) => void = () => {};
  const files = await fileList(folder, (name) =>
    close(readFile(folder, name).then((text): [string, string] => [name, text])));
  const picked = await show<Promise<[string, string]> | null>(null, (done) => {
    close = done;
    const fromDevice = async () => {
      const file = await pickFile(".json,application/json");
      if (file) done(file.text().then((text): [string, string] => [file.name, text]));
    };
    return [caption(title), files, buttons(pill("From this device", fromDevice), pill("Cancel", () => done(null)))];
  });
  if (!picked) return null;
  try {
    const [name, text] = await picked;
    return { name: name.replace(/\.json$/, ""), data: JSON.parse(text) };
  } catch (error) {
    await message(title, `Cannot open this file: ${reason(error)}`);
    return null;
  }
}

/** Saves text into the project or to this device. Returns the name, or null when cancelled. */
export async function saveFile(title: string, folder: Folder, suggested: string, text: string): Promise<string | null> {
  const input = h("input", { value: suggested, spellcheck: false, autocomplete: "off" });
  const files = await fileList(folder, (name) => (input.value = name.replace(/\.json$/, "")));
  const answer = await show<"save" | "download" | null>(null, (close) => {
    input.onkeydown = (e) => e.key === "Enter" && input.value.trim() && close("save");
    return [
      caption(title),
      h("label", { class: "field" }, h("span", {}, "Name"), input),
      files,
      buttons(
        pill("Download", () => close("download")),
        pill("Cancel", () => close(null)),
        pill("Save", () => input.value.trim() && close("save"), true),
      ),
    ];
  });
  if (!answer) return null;
  const name = input.value.trim().replace(/\.json$/i, "") || suggested;
  if (answer === "download") {
    download(`${name.split("/").pop()}.json`, new Blob([text], { type: "application/json" }));
    return name;
  }
  try {
    const exists = (await listFiles(folder)).includes(`${name}.json`);
    if (exists && !(await confirm(title, `${name} is already there. Replace it?`, "Replace"))) return null;
    await writeFile(folder, `${name}.json`, text);
    return name;
  } catch (error) {
    await message(title, `Cannot save this file: ${reason(error)}`);
    return null;
  }
}
