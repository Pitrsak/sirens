import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: { target: "es2022", assetsInlineLimit: 0 },
  worker: { format: "es" },
  // `npm run dev` gets songs from a running sirens-server
  server: { proxy: { "/api": "http://127.0.0.1:8484", "/songs": "http://127.0.0.1:8484" } },
});
