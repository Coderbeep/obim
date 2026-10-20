import process from "node:process";
import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { setInterval, clearInterval } from "node:timers";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { cpus, totalmem } from "node:os";
import ts from "typescript";

const { AbortController } = globalThis;

// Preserve the audited workload and execute its old implementation from Git;
// no source, profile, PDF, or application data is modified by this benchmark.
const argument = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const baselineRef = argument("baseline") ?? "a5b73ff544ecde26be21797811775592e906ffe8";
const load = async (source) => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
};
const baseline = await load(
  execFileSync("git", ["show", `${baselineRef}:src/renderer/src/features/files/pdfSearch.ts`], { encoding: "utf8" }),
);
const current = await load(
  readFileSync(new URL("../src/renderer/src/features/files/pdfGeometry.ts", import.meta.url), "utf8"),
);
const cases = [];
for (const count of [500, 1000, 2000]) {
  const strings = Array.from({ length: count }, (_, index) =>
    `${String(index).padStart(5, "0")} ${"cell value".repeat(5)}`.slice(0, 30),
  );
  const items = strings.map((str) => ({
    str,
    fontName: "font",
    width: str.length * 5,
    dir: "ltr",
    transform: [10, 0, 0, 10, 0, 0],
  }));
  const operators = {
    fnArray: [37, ...strings.map(() => 44)],
    argsArray: [["font", 10], ...strings.map((str) => [Array.from(str, (unicode) => ({ unicode, width: 500 }))])],
  };
  const implementations = {};
  for (const [name, implementation] of [
    ["baseline", baseline],
    ["indexed", current],
  ]) {
    const durationsMs = [];
    for (let repeat = 0; repeat < 6; repeat += 1) {
      const started = performance.now();
      const maps = implementation.createPdfTextItemAdvanceMaps(items, operators, new Set([44]), 37);
      const elapsed = performance.now() - started;
      if (maps.filter(Boolean).length !== count || maps.some((map) => map.starts[0] !== 0 || map.ends.at(-1) !== 15000))
        throw new Error("Incorrect benchmark geometry");
      if (repeat) durationsMs.push(Number(elapsed.toFixed(2)));
    }
    implementations[name] = { durationsMs, medianMs: [...durationsMs].sort((a, b) => a - b)[2] };
  }
  cases.push({ count, charactersPerItem: 30, totalCharacters: count * 30, ...implementations });
}
const controller = new AbortController();
let heartbeats = 0;
const interval = setInterval(() => {
  heartbeats += 1;
}, 1);
const stress = Array.from({ length: 2000 }, (_, i) => `${i} dense data`.padEnd(30, "."));
const operators = {
  fnArray: stress.map(() => 44),
  argsArray: stress.map((str) => [Array.from(str, (unicode) => ({ unicode, width: 500 }))]),
};
const slices = [];
const taskOptions = { signal: controller.signal, onSlice: (durationMs) => slices.push(durationMs) };
const started = performance.now();
const compact = await current.runPdfGeometrySteps(
  current.extractPdfGeometryRuns(operators, new Set([44])),
  taskOptions,
);
const prepared = await current.runPdfGeometrySteps(current.preparePdfGeometry(compact), taskOptions);
const maps = await current.runPdfGeometrySteps(
  current.mapPdfGeometryItems(
    prepared,
    stress.map((str, index) => ({ str, index, textScale: 0.01, width: 150 })),
  ),
  taskOptions,
);
clearInterval(interval);
const sliced = {
  durationMs: Number((performance.now() - started).toFixed(2)),
  heartbeats,
  mappedItems: maps.length,
  retainedPreparedBytes: prepared.retainedBytes,
  longestSliceMs: Number(Math.max(...slices).toFixed(2)),
};
const checks = {
  denseWithin1500ms: cases.at(-1).indexed.medianMs <= 1500 && sliced.durationMs <= 1500,
  fourfoldInputGrowthBelow8x: cases.at(-1).indexed.medianMs <= cases[0].indexed.medianMs * 8,
  heartbeatProgress: heartbeats > 0,
  noGeometrySliceAbove50ms: sliced.longestSliceMs <= 50,
};
const result = {
  kind: "Preserved synthetic geometry workload; algorithm timing is not browser input latency",
  baselineRef,
  nodeVersion: process.version,
  platform: `${process.platform}/${process.arch}`,
  machine: { cpu: cpus()[0]?.model, logicalCpus: cpus().length, memoryBytes: totalmem() },
  executedAt: new Date().toISOString(),
  cases,
  sliced,
  checks,
};
if (argument("output")) writeFileSync(argument("output"), `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (Object.values(checks).some((passed) => !passed)) process.exitCode = 1;
