import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isAbsolute, resolve } from "node:path";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));
const entries = Object.fromEntries(
  readdirSync(resolve(root, "src"), { recursive: true })
    .filter((name): name is string => typeof name === "string" && name.endsWith(".ts") && !name.endsWith(".d.ts"))
    .map((name) => [name.replaceAll("\\", "/").slice(0, -3), resolve(root, "src", name)]),
);

export default defineConfig(({ mode }) => ({
  root,
  base: "./",
  css: { postcss: { plugins: [] } },
  build:
    mode === "styles"
      ? {
          emptyOutDir: false,
          assetsInlineLimit: 0,
          rollupOptions: {
            input: resolve(root, "src/styles.css"),
            output: {
              assetFileNames: (asset) =>
                asset.names.some((name) => name.endsWith(".css")) ? "styles.css" : "assets/[name]-[hash][extname]",
            },
          },
        }
      : {
          minify: false,
          sourcemap: true,
          lib: {
            entry: entries,
            formats: ["es", "cjs"],
            fileName: (format, name) =>
              `${name.includes("/@pierre/icons/dist/") ? "vendor/pierre-icons/" + name.split("/@pierre/icons/dist/").pop() : name}.${format === "es" ? "js" : "cjs"}`,
          },
          rollupOptions: {
            external: (id) =>
              !id.startsWith(".") && !isAbsolute(id) && !id.startsWith("\0") && !id.startsWith("@pierre/icons"),
            output: { preserveModules: true, preserveModulesRoot: resolve(root, "src"), exports: "named" },
          },
        },
}));
