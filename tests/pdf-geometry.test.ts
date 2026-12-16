import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { createPdfTextItemAdvanceMaps } from "../src/renderer/src/features/files/pdfGeometry";
import { createPdfGeometryClient } from "../src/renderer/src/features/files/pdfGeometryClient";
import {
  createPdfGeometryProcessor,
  createLocalPdfGeometryWorker,
} from "../src/renderer/src/features/files/pdfGeometryProtocol";
import type { PdfGeometryMessage, PdfGeometryReply } from "../src/renderer/src/features/files/pdfGeometryProtocol";
import type { PdfTextItem, PdfTextOperatorList } from "../src/renderer/src/features/files/pdfSearch";
import { extractPdfGeometryRuns, runPdfGeometrySteps } from "../src/renderer/src/features/files/pdfGeometry";

const glyphs = (value: string, width = 500) => Array.from(value, (unicode) => ({ unicode, width }));
const operators = (texts: string[]): PdfTextOperatorList => ({
  fnArray: [37, ...texts.map(() => 44)],
  argsArray: [["font", 10], ...texts.map((text) => [glyphs(text)])],
});
const items = (texts: string[]): PdfTextItem[] =>
  texts.map((str) => ({ str, fontName: "font", width: str.length * 5, transform: [10, 0, 0, 10, 0, 0] }));
const request = (page: object, texts = ["ordinary text", "second passage"]) => ({
  page,
  items: items(texts),
  itemIndexes: [0],
  getOperatorList: vi.fn(async () => operators(texts)),
  showTextOperatorCodes: [44],
  setFontOperatorCode: 37,
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

test("indexed geometry finds substrings in longer runs and retains width/font scoring", () => {
  const [map] = createPdfTextItemAdvanceMaps(
    items(["Repeated passage"]),
    {
      fnArray: [37, 44, 37, 44, 44],
      argsArray: [
        ["other", 10],
        [glyphs("Repeated passage", 500)],
        ["font", 10],
        [glyphs("Repeated passage", 900)],
        [glyphs("prefix Repeated passage suffix", 500)],
      ],
    },
    new Set([44]),
    37,
  );
  assert.ok(map);
  assert.equal(map.starts[0], "prefix ".length * 500);
  assert.equal(map.itemEnd - map.itemStart, "Repeated passage".length * 500);
});

test("repeated text uses each item's width score without cross-item geometry reuse", () => {
  const [narrow, wide] = createPdfTextItemAdvanceMaps(
    [
      { ...items(["Repeated"])[0], width: 40 },
      { ...items(["Repeated"])[0], width: 80 },
    ],
    { fnArray: [37, 44, 44], argsArray: [["font", 10], [glyphs("Repeated", 1000)], [glyphs("Repeated", 500)]] },
    new Set([44]),
    37,
  );
  assert.equal(narrow?.ends.at(-1), 4000);
  assert.equal(wide?.ends.at(-1), 8000);
});

test("geometry client maps demanded items and reuses prepared data and maps", async () => {
  const messages: PdfGeometryMessage[] = [];
  const worker = createLocalPdfGeometryWorker();
  const post = worker.postMessage.bind(worker);
  worker.postMessage = (message, transfer) => {
    messages.push(message);
    post(message, transfer);
  };
  const client = createPdfGeometryClient({ workerFactory: () => worker });
  try {
    const input = request({});
    const first = await client.getMaps(input);
    assert.ok(first[0]);
    assert.equal(first[1], null);
    assert.deepEqual(
      messages
        .filter((message) => message.type === "maps")
        .flatMap((message) => (message.type === "maps" ? message.items.map((item) => item.index) : [])),
      [0],
    );
    assert.equal((await client.getMaps(input))[0], first[0]);
    assert.ok((await client.getMaps({ ...input, itemIndexes: [0, 1] }))[1]);
    assert.equal(input.getOperatorList.mock.calls.length, 1);
    assert.equal(messages.filter((message) => message.type === "prepare").length, 1);
    assert.equal(client.stats.pendingJobs, 0);
  } finally {
    client.dispose();
  }
  assert.equal(client.stats.bytes, 0);
  assert.equal(client.stats.pages, 0);
});

test("geometry client aborts while operator loading and ignores the old document result", async () => {
  const client = createPdfGeometryClient({ workerFactory: () => createLocalPdfGeometryWorker() });
  const slow = deferred<PdfTextOperatorList>();
  const page = {};
  const old = client.getMaps({ ...request(page), getOperatorList: () => slow.promise, revision: "old" });
  const rejected = assert.rejects(old, { name: "AbortError" });
  const newer = await client.getMaps({ ...request(page), revision: "new" });
  assert.ok(newer[0]);
  await rejected;
  slow.resolve(operators(["obsolete"]));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(client.stats.pages, 1);
  client.dispose();
});

test("disposing the geometry client cancels a request before PDF.js finishes loading", async () => {
  const client = createPdfGeometryClient();
  const slow = deferred<PdfTextOperatorList>();
  const pending = client.getMaps({ ...request({}), getOperatorList: () => slow.promise });
  client.dispose();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(client.stats.pendingJobs, 0);
  slow.resolve(operators(["late"]));
});

test("geometry extraction yields actual tasks and observes cancellation", async () => {
  const controller = new AbortController();
  let ticks = 0;
  const heartbeat = setTimeout(() => {
    ticks += 1;
    controller.abort();
  }, 0);
  try {
    await assert.rejects(
      runPdfGeometrySteps(
        extractPdfGeometryRuns(operators(Array.from({ length: 2000 }, (_, i) => `item ${i}`)), new Set([44]), 37),
        { signal: controller.signal, sliceMs: 0 },
      ),
      { name: "AbortError" },
    );
    assert.equal(ticks, 1);
  } finally {
    clearTimeout(heartbeat);
  }
});

test("worker map computation yields to cancellation and cannot publish stale maps", async () => {
  const controller = new AbortController();
  let phase = "";
  let now = 0;
  const worker = createLocalPdfGeometryWorker({
    now: () => ++now,
    sliceMs: 0,
    yieldControl: async () => {
      if (phase === "maps") controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  });
  const post = worker.postMessage.bind(worker);
  worker.postMessage = (message, transfer) => {
    phase = message.type;
    post(message, transfer);
  };
  const client = createPdfGeometryClient({ workerFactory: () => worker });
  const texts = Array.from({ length: 100 }, (_, i) => `item ${i} repeated content`);
  try {
    await assert.rejects(
      client.getMaps({ ...request({}, texts), itemIndexes: texts.map((_, i) => i), signal: controller.signal }),
      { name: "AbortError" },
    );
    assert.equal(client.stats.pendingJobs, 0);
  } finally {
    client.dispose();
  }
});

test("geometry cache evicts least-recent pages and respects the byte cap", async () => {
  const client = createPdfGeometryClient({ maxPages: 2, workerFactory: () => createLocalPdfGeometryWorker() });
  const inputs = [request({}), request({}), request({})];
  try {
    for (const input of inputs) await client.getMaps(input);
    assert.equal(client.stats.pages, 2);
    assert.equal(client.stats.evictions, 1);
    await client.getMaps(inputs[0]);
    assert.equal(inputs[0].getOperatorList.mock.calls.length, 2);
    assert.equal(client.stats.pages, 2);
  } finally {
    client.dispose();
  }
  const small = createPdfGeometryClient({ maxBytes: 64, workerFactory: () => createLocalPdfGeometryWorker() });
  try {
    assert.deepEqual(await small.getMaps(request({})), [null, null]);
    assert.ok(small.stats.bytes <= 64);
    assert.equal(small.stats.workerCreated, false);
  } finally {
    small.dispose();
  }
});

test("failed operator extraction retains the accurate DOM fallback and can retry", async () => {
  const client = createPdfGeometryClient({ workerFactory: () => createLocalPdfGeometryWorker() });
  const input = request({});
  try {
    assert.deepEqual(
      await client.getMaps({
        ...input,
        getOperatorList: async () => {
          throw new Error("worker unavailable");
        },
      }),
      [null, null],
    );
    assert.ok((await client.getMaps(input))[0]);
  } finally {
    client.dispose();
  }
});

test("overlapping page requests coalesce their maps after one preparation", async () => {
  const messages: PdfGeometryMessage[] = [];
  const worker = createLocalPdfGeometryWorker();
  const post = worker.postMessage.bind(worker);
  worker.postMessage = (message, transfer) => {
    messages.push(message);
    post(message, transfer);
  };
  const client = createPdfGeometryClient({ workerFactory: () => worker });
  const input = request({});
  try {
    const [first, second] = await Promise.all([
      client.getMaps(input),
      client.getMaps({ ...input, itemIndexes: [0, 1] }),
    ]);
    assert.equal(first[0], second[0]);
    assert.equal(input.getOperatorList.mock.calls.length, 1);
    const mappedIndexes = messages.flatMap((message) =>
      message.type === "maps" ? message.items.map((item) => item.index) : [],
    );
    assert.deepEqual(mappedIndexes, [0, 1]);
  } finally {
    client.dispose();
  }
});

test("preparation concurrency is bounded and cancellation frees a blocked PDF.js slot", async () => {
  const client = createPdfGeometryClient({ workerFactory: () => createLocalPdfGeometryWorker() });
  const blocked = deferred<PdfTextOperatorList>();
  const abort = new AbortController();
  const first = client.getMaps({ ...request({}), getOperatorList: () => blocked.promise, signal: abort.signal });
  const firstRejected = assert.rejects(first, { name: "AbortError" });
  const second = client.getMaps({ ...request({}), getOperatorList: () => blocked.promise });
  const secondRejected = assert.rejects(second, { name: "AbortError" });
  const third = client.getMaps(request({}));
  assert.equal(client.stats.activePreparations, 2);
  assert.equal(client.stats.queuedPreparations, 1);
  abort.abort();
  assert.ok((await third)[0]);
  await firstRejected;
  client.dispose();
  await secondRejected;
  blocked.resolve(operators(["late"]));
});

test("geometry byte accounting includes prepared indexes and returned advance buffers", async () => {
  const worker = createLocalPdfGeometryWorker();
  let preparedBytes = 0;
  const add = worker.addEventListener.bind(worker);
  worker.addEventListener = ((
    type: "message" | "error",
    listener: ((event: MessageEvent<PdfGeometryReply>) => void) | ((event: ErrorEvent) => void),
  ) => {
    if (type === "message")
      add("message", (event) => {
        if (event.data.type === "prepared") preparedBytes = event.data.bytes;
        (listener as (event: MessageEvent<PdfGeometryReply>) => void)(event);
      });
    else add("error", listener as (event: ErrorEvent) => void);
  }) as typeof worker.addEventListener;
  const client = createPdfGeometryClient({ workerFactory: () => worker });
  try {
    const maps = await client.getMaps(request({}));
    assert.ok(maps[0]);
    assert.equal(client.stats.bytes, preparedBytes + 48 + maps[0].starts.byteLength + maps[0].ends.byteLength);
  } finally {
    client.dispose();
  }
});

test("worker failure evicts prepared and mapped state, keeps DOM fallback and allows retry", async () => {
  const broken = createLocalPdfGeometryWorker();
  let crash: (event: ErrorEvent) => void = () => undefined;
  const add = broken.addEventListener.bind(broken);
  broken.addEventListener = ((
    type: "message" | "error",
    listener: ((event: MessageEvent<PdfGeometryReply>) => void) | ((event: ErrorEvent) => void),
  ) => {
    if (type === "error") crash = listener as (event: ErrorEvent) => void;
    else add("message", listener as (event: MessageEvent<PdfGeometryReply>) => void);
  }) as typeof broken.addEventListener;
  const post = broken.postMessage.bind(broken);
  broken.postMessage = (message, transfer) => {
    if (message.type === "maps") queueMicrotask(() => crash({ message: "simulated worker crash" } as ErrorEvent));
    else post(message, transfer);
  };
  const factory = vi
    .fn()
    .mockReturnValueOnce(broken)
    .mockImplementation(() => createLocalPdfGeometryWorker());
  const client = createPdfGeometryClient({ workerFactory: factory });
  const input = request({});
  try {
    assert.deepEqual(await client.getMaps(input), [null, null]);
    assert.equal(client.stats.bytes, 0);
    assert.equal(client.stats.pendingJobs, 0);
    assert.ok((await client.getMaps(input))[0]);
    assert.equal(factory.mock.calls.length, 2);
  } finally {
    client.dispose();
  }
});

test("worker scheduler bounds active jobs and prioritizes visible maps over queued extraction", async () => {
  const replies: PdfGeometryReply[] = [];
  const processor = createPdfGeometryProcessor((reply) => replies.push(reply), { sliceMs: 0 });
  const runs = (text: string) => [
    { strings: Array.from(text), advances: Float64Array.from(Array.from(text, () => 500)), fontName: "font" },
  ];
  const until = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 1000 && !condition(); attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 1));
    assert.ok(condition());
  };
  try {
    processor.receive({ type: "prepare", id: 1, pageId: 1, runs: runs("ordinary text") });
    await until(() => replies.some((reply) => reply.id === 1));
    processor.receive({ type: "prepare", id: 2, pageId: 2, runs: runs("background".repeat(100)) });
    processor.receive({ type: "prepare", id: 3, pageId: 3, runs: runs("background".repeat(100)) });
    processor.receive({ type: "prepare", id: 4, pageId: 4, runs: runs("queued"), priority: 10 });
    processor.receive({
      type: "maps",
      id: 5,
      pageId: 1,
      items: [{ index: 0, str: "ordinary text", textScale: 0.01 }],
      priority: 0,
    });
    processor.receive({ type: "prepare", id: 6, pageId: 6, runs: runs("canceled"), priority: 10 });
    assert.equal(processor.stats.activeJobs, 2);
    assert.equal(processor.stats.queuedJobs, 3);
    processor.receive({ type: "cancel", id: 6 });
    assert.equal(processor.stats.queuedJobs, 2);
    await until(() => replies.some((reply) => reply.id === 4));
    assert.ok(replies.findIndex((reply) => reply.id === 5) < replies.findIndex((reply) => reply.id === 4));
    assert.ok(replies.some((reply) => reply.id === 6 && reply.type === "error" && reply.aborted));
  } finally {
    processor.dispose();
  }
});
