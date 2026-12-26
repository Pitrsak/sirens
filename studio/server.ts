/** What the page cannot do by itself: files in the project's assets folder and Art-Net. */

import { createSocket } from "node:dgram";
import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIPv4 } from "node:net";
import path from "node:path";
import type { Plugin } from "vite";

const ASSETS = path.resolve(import.meta.dirname, "../assets");
const FOLDERS: Record<string, RegExp> = {
  songs: /\.json$/,
  presets: /\.json$/,
  samples: /\.(wav|aiff?|flac|mp3|ogg|m4a)$/i,
};
const MAX_BYTES = 100e6;

class Refused extends Error {
  constructor(readonly status: number, text: string) {
    super(text);
  }
}

async function body(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Refused(413, "The file is too big.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function list(folder: string): Promise<string[]> {
  const root = path.join(ASSETS, folder);
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((e) => e.isFile() && FOLDERS[folder].test(e.name))
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .sort((a, b) => path.dirname(a).localeCompare(path.dirname(b)) || a.localeCompare(b));
}

/** /<folder> lists, /<folder>/<name> reads (GET) or writes (PUT). */
async function files(request: IncomingMessage, address: string): Promise<string | Buffer> {
  const [, folder, ...rest] = address.split("/").map(decodeURIComponent);
  if (!Object.hasOwn(FOLDERS, folder)) throw new Refused(404, "No such folder.");
  if (!rest.length) return JSON.stringify(await list(folder));

  // plain names only: nothing may lead out of the folder
  const odd = (part: string) => !part || part.startsWith(".") || /[\\/:*?"<>|\0]/.test(part);
  if (rest.some(odd) || !FOLDERS[folder].test(rest.at(-1)!)) throw new Refused(400, "This name cannot be used.");
  let file = path.join(ASSETS, folder, ...rest);

  if (request.method === "GET") {
    return readFile(file).catch(() => {
      throw new Refused(404, "The file is not there.");
    });
  }
  if (request.method !== "PUT") throw new Refused(405, "Only GET and PUT.");
  const data = await body(request);
  if (folder === "samples") {
    // other songs may use a sound of this name: keep it and find a free one
    const { dir, name, ext } = path.parse(file);
    for (let n = 2; ; n++) {
      const old = await readFile(file).catch(() => null);
      if (!old || old.equals(data)) break;
      file = path.join(dir, `${name} ${n}${ext}`);
    }
  }
  // first a temporary file, so a crash cannot leave half a song
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${process.pid}-${Date.now()}.tmp`);
  await writeFile(temporary, data);
  await rename(temporary, file);
  return path.relative(path.join(ASSETS, folder), file).split(path.sep).join("/");
}

const socket = createSocket("udp4");
socket.bind(() => socket.setBroadcast(true));
socket.unref();
let sequence = 1;

/** Sends one colour as an ArtDmx packet: 512 channels, all zero but the three of the light. */
async function light(request: IncomingMessage): Promise<string> {
  // other pages cannot send this type without asking first
  if (request.method !== "POST" || !request.headers["content-type"]?.startsWith("application/json")) {
    throw new Refused(405, "Only POST with JSON.");
  }
  const { ip, universe, address, rgb } = JSON.parse((await body(request)).toString());
  if (!isIPv4(ip)) throw new Refused(400, `'${ip}' is not a valid IP address.`);
  const packet = Buffer.alloc(18 + 512);
  packet.write("Art-Net\0", "latin1");
  packet.writeUInt16LE(0x5000, 8); // ArtDmx
  packet.writeUInt16BE(14, 10); // protocol version
  packet[12] = sequence; // 1..255, so the receiver can drop late packets
  packet[14] = universe & 0xff;
  packet[15] = (universe >> 8) & 0x7f;
  packet.writeUInt16BE(512, 16);
  const start = Math.min(510, Math.max(1, Math.trunc(address)));
  rgb.slice(0, 3).forEach((value: number, i: number) => (packet[17 + start + i] = value));
  sequence = (sequence % 255) + 1;
  await new Promise<void>((resolve, reject) =>
    socket.send(packet, 6454, ip, (error) =>
      error ? reject(new Refused(502, `Cannot send: ${error.message}`)) : resolve()));
  return "";
}

function api(request: IncomingMessage, response: ServerResponse, next: () => void) {
  const address = (request.url ?? "").split("?")[0];
  const answer = address.startsWith("/files/") ? files(request, address.slice("/files".length))
    : address === "/light" ? light(request) : null;
  if (!answer) return next();
  answer.then((data) => response.end(data), (error) => {
    response.statusCode = error instanceof Refused ? error.status : 500;
    response.end(error.message);
  });
}

/** Prints the address for other devices when Tailscale passes one on to this port. */
function printTailscale(port: number) {
  execFile("tailscale", ["serve", "status", "--json"], (error, text) => {
    if (error) return;
    const web: Record<string, { Handlers: Record<string, { Proxy?: string }> }> = JSON.parse(text).Web ?? {};
    for (const [host, { Handlers }] of Object.entries(web)) {
      if (Handlers["/"]?.Proxy?.endsWith(`:${port}`)) console.log(`  ➜  Phone:   https://${host.replace(/:443$/, "")}/`);
    }
  });
}

export const sirensServer = (): Plugin => ({
  name: "sirens-server",
  configurePreviewServer({ middlewares, httpServer, config }) {
    middlewares.use("/api", api);
    httpServer.once("listening", () => setTimeout(printTailscale, 300, config.preview.port));
  },
});
