import { defineConfig } from "vite";
import { sirensServer } from "./server.ts";

// Only this computer can connect directly. Tailscale passes other devices on, with the https they need for sound.
const address = { host: "127.0.0.1", port: 8484, strictPort: true, allowedHosts: [".ts.net"] };

export default defineConfig({
  base: "./",
  plugins: [sirensServer()],
  build: { target: "es2023", assetsInlineLimit: 0 },
  worker: { format: "es" },
  preview: address,
});
