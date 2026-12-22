/** Songs, presets and sounds in the project's assets folder, and files on this device. */

export type Folder = "songs" | "presets" | "samples";

const url = (folder: Folder, name = "") =>
  `api/files/${folder}${name && "/" + name.split("/").map(encodeURIComponent).join("/")}`;

async function request(address: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(address, init);
  if (!response.ok) throw new Error((await response.text()) || response.statusText);
  return response;
}

/** Names like "drums/kick.json". */
export const listFiles = async (folder: Folder): Promise<string[]> => (await request(url(folder))).json();
export const readFile = async (folder: Folder, name: string): Promise<string> => (await request(url(folder, name))).text();

/** Returns the name it got: a sound never replaces a different one of the same name. */
export const writeFile = async (folder: Folder, name: string, data: string | Blob): Promise<string> =>
  (await request(url(folder, name), { method: "PUT", body: data })).text();

export function download(name: string, data: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(data);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Lets the user pick a file on this device. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

// --- sounds for the Sampler ---

interface Sound {
  data: Float32Array;
  rate: number;
}

const RATE = 44100;
const sounds = new Map<string, Promise<Sound | null>>();
const baseName = (path: string) => path.split(/[\\/]/).pop()!;

/** The first channel of a sound file. */
async function decode(data: ArrayBuffer): Promise<Sound> {
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
  return { data: sound.getChannelData(0), rate: RATE };
}

/** The sound a Sampler block points to, or null when the file is not there. */
export function loadSample(path: string): Promise<Sound | null> {
  const name = baseName(path);
  let sound = sounds.get(name);
  if (!sound) {
    sound = request(url("samples", name)).then((r) => r.arrayBuffer()).then(decode).catch(() => {
      sounds.delete(name);
      return null;
    });
    sounds.set(name, sound);
  }
  return sound;
}

/** Checks a sound file and keeps it with the project. Returns the path for the song file. */
export async function addSample(file: File): Promise<string> {
  const sound = await decode(await file.arrayBuffer()).catch(() => {
    throw new Error("The browser does not understand this sound file.");
  });
  const name = await writeFile("samples", file.name, file);
  sounds.set(name, Promise.resolve(sound));
  return `assets/samples/${name}`;
}
