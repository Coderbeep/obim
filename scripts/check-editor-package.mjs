import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const editor = join(root, "packages/editor");
const temporary = mkdtempSync(join(tmpdir(), "obim-editor-consumer-"));
const consumer = join(temporary, "consumer");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
function run(command, args, cwd = consumer, capture = false) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: capture ? "pipe" : "inherit",
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, CI: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} ${args.join(" ")} failed${capture ? `\n${result.stderr}` : ""}`);
  return result.stdout;
}
function installed(name) {
  const path = [join(editor, "node_modules", name), join(root, "node_modules", name)].find(existsSync);
  assert.ok(path, `Install declared dependency ${name} before running this offline check.`);
  return realpathSync(path);
}
try {
  assert.ok(existsSync(join(editor, "dist/index.d.ts")), "Run pnpm run build:editor first.");
  const [packed] = JSON.parse(
    run(
      process.platform === "win32" ? process.execPath : "npm",
      [
        ...(process.platform === "win32" ? [join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")] : []),
        "pack",
        "--ignore-scripts",
        "--json",
        "--pack-destination",
        temporary,
        "--cache",
        join(temporary, "npm-cache"),
      ],
      editor,
      true,
    ),
  );
  cpSync(join(editor, "consumer"), consumer, { recursive: true });
  const destination = join(consumer, "node_modules/@obim/editor");
  mkdirSync(destination, { recursive: true });
  run("tar", ["-xzf", join(temporary, packed.filename), "--strip-components=1", "-C", destination]);
  const manifest = readJson(join(destination, "package.json"));
  const development = readJson(join(editor, "package.json")).devDependencies;
  for (const name of new Set([
    ...Object.keys(manifest.dependencies),
    ...Object.keys(manifest.peerDependencies),
    ...Object.keys(development),
  ])) {
    const target = join(consumer, "node_modules", name);
    mkdirSync(dirname(target), { recursive: true });
    symlinkSync(installed(name), target, process.platform === "win32" ? "junction" : "dir");
  }
  for (const file of readdirSync(join(destination, "dist"), { recursive: true })) {
    if (!/\.(?:js|cjs|d\.ts)$/.test(file)) continue;
    assert.doesNotMatch(
      readFileSync(join(destination, "dist", file), "utf8"),
      /@renderer\/|@shared\/|window\.(?:api|config)\b/,
      `${file} leaks an Obim integration`,
    );
  }
  const css = readFileSync(join(destination, "dist/styles.css"), "utf8");
  assert.doesNotMatch(css, /@(apply|reference|tailwind|source|import)\b/, "CSS contains unresolved build directives");
  assert.match(css, /\.cm-editor/);
  assert.match(css, /\.katex/);
  const fontUrls = [...css.matchAll(/url\(["']?([^"')]+\.(?:woff2?|ttf))["']?\)/g)].map((match) => match[1]);
  assert.ok(fontUrls.length, "Package CSS must include local math font URLs.");
  for (const url of fontUrls) {
    assert.ok(
      !url.startsWith("/") && existsSync(resolve(destination, "dist", url)),
      `Missing portable font asset: ${url}`,
    );
  }
  run(process.execPath, [join(installed("typescript"), "bin/tsc"), "-p", "tsconfig.json"]);
  run(process.execPath, [
    join(installed("typescript"), "bin/tsc"),
    "-p",
    "tsconfig.json",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
  ]);
  run(process.execPath, [join(installed("vitest"), "vitest.mjs"), "run", "--config", "vitest.config.mjs"]);
  run(process.execPath, [join(installed("vite"), "bin/vite.js"), "build", "--config", "vite.config.mjs"]);
  run(process.execPath, [
    "--input-type=commonjs",
    "-e",
    "const assert = require('node:assert/strict'); const table = require('@obim/editor/table-runtime'); assert.equal(typeof table.markdownTables, 'function');",
  ]);
  console.log(
    `Packed ${manifest.name}@${manifest.version} passed Bundler/NodeNext consumer types, behavior, browser build, CJS table runtime, CSS and ${fontUrls.length} font references.`,
  );
  console.log("Dependency validation used installed declared dependencies; no registry installation was performed.");
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
