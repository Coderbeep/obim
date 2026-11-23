import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: { name: "node", environment: "node", include: ["tests/**/*.test.ts"] },
      },
      {
        extends: true,
        test: { name: "renderer", environment: "jsdom", include: ["tests/**/*.vitest.ts"] },
      },
    ],
    server: { deps: { inline: ["@pierre/icons"] } },
  },
});
