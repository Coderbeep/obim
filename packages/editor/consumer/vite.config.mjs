import { defineConfig } from "vite";

export default defineConfig({
  logLevel: "warn",
  css: { postcss: { plugins: [] } },
  build: { assetsInlineLimit: 0 },
});
