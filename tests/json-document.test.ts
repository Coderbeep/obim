import assert from "node:assert/strict";
import { describe, it } from "vitest";

import {
  applyJsonTextEdits,
  buildJsonStructure,
  collectJsonBranchKeys,
  defaultJsonExpandedKeys,
  detectJsonEol,
  formatJsonEdits,
  minifyJsonEdits,
  validateJsonText,
} from "../src/renderer/src/features/editor/json/jsonDocument";

describe("JSON document validation", () => {
  it("accepts strict JSON and rejects comments, trailing commas and empty content", () => {
    assert.deepEqual(validateJsonText('{"answer":42}'), { valid: true, error: null });

    const trailingComma = validateJsonText('{"answer":42,}');
    assert.equal(trailingComma.valid, false);
    assert.match(trailingComma.valid ? "" : trailingComma.error.message, /Expected/);

    const comment = validateJsonText('{"answer":42 // no\n}');
    assert.equal(comment.valid, false);
    assert.match(comment.valid ? "" : comment.error.message, /Comments are not allowed/);

    assert.equal(validateJsonText("").valid, false);
  });

  it("reports the offset of the first syntax error", () => {
    const result = validateJsonText('{"answer": }');
    assert.equal(result.valid, false);
    if (result.valid) return;
    assert.equal(result.error.offset, 11);
  });
});

describe("JSON document formatting", () => {
  it("formats with two spaces while preserving key order and the source EOL", () => {
    const source = '{"z":1,"a":{"b":[true,null]}}';
    const formatted = applyJsonTextEdits(source, formatJsonEdits(source));
    assert.equal(formatted, '{\n  "z": 1,\n  "a": {\n    "b": [\n      true,\n      null\n    ]\n  }\n}\n');
    assert.equal(detectJsonEol('{\r\n  "a": 1\r\n}\r\n'), "\r\n");
    assert.equal(applyJsonTextEdits('{"a":1}', formatJsonEdits('{"a":1}')).includes("\r\n"), false);
  });

  it("does not format invalid JSON", () => {
    assert.deepEqual(formatJsonEdits('{"a":}'), []);
    assert.deepEqual(minifyJsonEdits('{"a":}'), []);
  });

  it("minifies by removing trivia without rewriting values or escapes", () => {
    const source = '{\n  "message": "a\\u0020b",\n  "number": 1.0e+2,\n  "items": [ 1, 2 ]\n}\n';
    const minified = applyJsonTextEdits(source, minifyJsonEdits(source));
    assert.equal(minified, '{"message":"a\\u0020b","number":1.0e+2,"items":[1,2]}');
  });
});

describe("JSON structure", () => {
  it("preserves exact number tokens and accepts escaped Unicode and duplicate keys", () => {
    const structure = buildJsonStructure('{"\\ud800":9007199254740993,"n":1.0e+200,"n":1e400}');
    const children = structure.root!.children;
    assert.equal(children[0].key, "\ud800");
    assert.deepEqual(
      children.map((node) => node.preview),
      ["9007199254740993", "1.0e+200", "1e400"],
    );
    assert.equal(new Set(children.map((node) => node.id)).size, 3);
  });

  it("keeps excessively nested documents readable without crashing or rewriting them", () => {
    const text = "[".repeat(20000) + "0" + "]".repeat(20000);
    const structure = buildJsonStructure(text);
    assert.equal(structure.root, null);
    assert.match(structure.error!, /too deeply nested/);
    assert.deepEqual(formatJsonEdits(text), []);
    assert.deepEqual(minifyJsonEdits(text), []);
  });

  it("builds keys, array indices, line numbers and previews", () => {
    const text = '{\n  "name": "Obim",\n  "items": [true, null],\n  "nested": { "count": 2 }\n}';
    const structure = buildJsonStructure(text);
    assert.equal(structure.truncated, false);
    assert.equal(structure.nodeCount, 7);

    const root = structure.root;
    assert.ok(root);
    assert.equal(root.kind, "object");
    assert.equal(root.key, null);
    assert.equal(root.line, 1);
    assert.equal(root.childCount, 3);

    const [name, items, nested] = root.children;
    assert.equal(name.key, "name");
    assert.equal(name.kind, "string");
    assert.equal(name.preview, '"Obim"');
    assert.equal(name.line, 2);

    assert.equal(items.key, "items");
    assert.equal(items.kind, "array");
    assert.equal(items.children[0].index, 0);
    assert.equal(items.children[0].line, 3);
    assert.equal(items.children[1].index, 1);
    assert.equal(items.children[1].preview, "null");

    assert.equal(nested.key, "nested");
    assert.equal(nested.children[0].key, "count");
    assert.equal(nested.children[0].line, 4);
  });

  it("caps the tree and marks the truncation", () => {
    const structure = buildJsonStructure('{"a":[1,2,3],"b":[4,5,6]}', 4);
    assert.equal(structure.truncated, true);
    assert.equal(structure.nodeCount, 4);
    assert.equal(structure.root?.children.length, 1);
    assert.equal(structure.root?.children[0].truncated, true);
  });

  it("returns an empty structure for empty or non-JSON content", () => {
    assert.deepEqual(buildJsonStructure(""), { root: null, nodeCount: 0, truncated: false });
    assert.deepEqual(buildJsonStructure("not json"), { root: null, nodeCount: 0, truncated: false });
  });

  it("collects branch keys and expands small documents fully but limits large ones", () => {
    const small = buildJsonStructure('{"a":{"b":1},"c":[2]}');
    const smallBranches = collectJsonBranchKeys(small.root);
    assert.equal(smallBranches.length, 3);
    assert.deepEqual(defaultJsonExpandedKeys(small.root, small.nodeCount), smallBranches);

    const large = buildJsonStructure(JSON.stringify({ a: { b: { c: { d: 1 } } }, e: { f: { g: { h: 2 } } } }));
    const expanded = defaultJsonExpandedKeys(large.root, 301);
    assert.ok(expanded.length > 0);
    assert.ok(expanded.length < collectJsonBranchKeys(large.root).length);
  });
});
