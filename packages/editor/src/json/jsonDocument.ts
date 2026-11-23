import { createScanner, format, parse, parseTree, printParseErrorCode, type Node, type ParseError } from "jsonc-parser";

const JSON_PARSE_OPTIONS = {
  allowTrailingComma: false,
  disallowComments: true,
} as const;

const JSON_FORMAT_OPTIONS = {
  insertSpaces: true,
  tabSize: 2,
} as const;

const TOKEN_LINE_COMMENT = 12;
const TOKEN_BLOCK_COMMENT = 13;
const TOKEN_LINE_BREAK = 14;
const TOKEN_TRIVIA = 15;
const TOKEN_EOF = 17;

export const JSON_STRUCTURE_NODE_LIMIT = 1500;
const JSON_STRUCTURE_EXPAND_ALL_LIMIT = 300;
const JSON_STRUCTURE_LARGE_EXPAND_DEPTH = 2;
const JSON_PREVIEW_LIMIT = 60;

const PARSE_ERROR_MESSAGES: Record<string, string> = {
  InvalidSymbol: "Invalid symbol",
  InvalidNumberFormat: "Invalid number format",
  PropertyNameExpected: "Expected a property name",
  ValueExpected: "Expected a value",
  ColonExpected: "Expected ':' after the property name",
  CommaExpected: "Expected ',' or a closing bracket",
  CloseBraceExpected: "Expected '}'",
  CloseBracketExpected: "Expected ']'",
  EndOfFileExpected: "Unexpected content after the JSON value",
  InvalidCommentToken: "Comments are not allowed in JSON",
  UnexpectedEndOfComment: "Unexpected end of comment",
  UnexpectedEndOfString: "Unexpected end of string",
  UnexpectedEndOfNumber: "Unexpected end of number",
  InvalidUnicode: "Invalid Unicode escape",
  InvalidEscapeCharacter: "Invalid escape character",
  InvalidCharacter: "Invalid character",
};

export interface JsonTextEdit {
  from: number;
  to: number;
  insert: string;
}

export interface JsonValidationError {
  message: string;
  offset: number;
  length: number;
}

export type JsonValidation = { valid: true; error: null } | { valid: false; error: JsonValidationError };

export type JsonValueKind = "object" | "array" | "string" | "number" | "boolean" | "null";

export interface JsonStructureNode {
  id: string;
  key: string | null;
  index: number | null;
  kind: JsonValueKind;
  preview: string;
  line: number;
  offset: number;
  childCount: number;
  children: JsonStructureNode[];
  truncated: boolean;
}

export interface JsonStructure {
  root: JsonStructureNode | null;
  nodeCount: number;
  truncated: boolean;
  error?: string;
}

export const detectJsonEol = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");

export function validateJsonText(text: string): JsonValidation {
  const errors: ParseError[] = [];
  try {
    parse(text, errors, JSON_PARSE_OPTIONS);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { valid: false, error: { message: "This JSON is too deeply nested to format.", offset: 0, length: 0 } };
  }
  const error = errors[0];
  if (!error) return { valid: true, error: null };
  return {
    valid: false,
    error: {
      message: PARSE_ERROR_MESSAGES[printParseErrorCode(error.error)] ?? "Invalid JSON",
      offset: error.offset,
      length: error.length,
    },
  };
}

const toTextEdits = (edits: readonly { offset: number; length: number; content: string }[]): JsonTextEdit[] =>
  edits
    .map((edit) => ({ from: edit.offset, to: edit.offset + edit.length, insert: edit.content }))
    .sort((left, right) => left.from - right.from);

export function formatJsonEdits(text: string): JsonTextEdit[] {
  if (!validateJsonText(text).valid) return [];
  const edits = format(text, undefined, {
    ...JSON_FORMAT_OPTIONS,
    eol: detectJsonEol(text),
    insertFinalNewline: true,
  });
  return toTextEdits(edits);
}

export function minifyJsonEdits(text: string): JsonTextEdit[] {
  if (!validateJsonText(text).valid) return [];
  const scanner = createScanner(text, false);
  const edits: JsonTextEdit[] = [];
  let token = scanner.scan();
  while (token !== TOKEN_EOF) {
    if (
      token === TOKEN_LINE_COMMENT ||
      token === TOKEN_BLOCK_COMMENT ||
      token === TOKEN_LINE_BREAK ||
      token === TOKEN_TRIVIA
    ) {
      const offset = scanner.getTokenOffset();
      const length = scanner.getTokenLength();
      if (length > 0) edits.push({ from: offset, to: offset + length, insert: "" });
    }
    token = scanner.scan();
  }
  return edits;
}

export function applyJsonTextEdits(text: string, edits: readonly JsonTextEdit[]) {
  let result = text;
  for (const edit of [...edits].sort((left, right) => right.from - left.from)) {
    result = result.slice(0, edit.from) + edit.insert + result.slice(edit.to);
  }
  return result;
}

const buildLineStarts = (text: string) => {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 13) {
      if (text.charCodeAt(index + 1) === 10) index += 1;
      starts.push(index + 1);
    } else if (code === 10) {
      starts.push(index + 1);
    }
  }
  return starts;
};

const lineNumberAt = (lineStarts: readonly number[], offset: number) => {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (lineStarts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
};

const truncatePreview = (value: string) =>
  value.length > JSON_PREVIEW_LIMIT ? `${value.slice(0, JSON_PREVIEW_LIMIT - 1)}…` : value;

const primitivePreview = (node: Node, text: string) => {
  if (node.type === "number") return truncatePreview(text.slice(node.offset, node.offset + node.length));
  if (node.type === "string") return truncatePreview(JSON.stringify(node.value ?? ""));
  if (node.type === "null") return "null";
  return truncatePreview(String(node.value));
};

const valuePreview = (node: Node, childCount: number, text: string) => {
  if (node.type === "object") return `{${childCount}}`;
  if (node.type === "array") return `[${childCount}]`;
  return primitivePreview(node, text);
};

const structureId = (parentId: string, segment: string, occurrence: number) =>
  `${parentId}/${JSON.stringify(segment)}#${occurrence}`;

export function buildJsonStructure(text: string, nodeLimit = JSON_STRUCTURE_NODE_LIMIT): JsonStructure {
  const errors: ParseError[] = [];
  let tree: Node | undefined;
  try {
    tree = parseTree(text, errors, JSON_PARSE_OPTIONS);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { root: null, nodeCount: 0, truncated: false, error: "This JSON is too deeply nested to inspect." };
  }
  if (!tree || errors.length) return { root: null, nodeCount: 0, truncated: false };

  const lineStarts = buildLineStarts(text);
  let nodeCount = 0;
  let truncated = false;

  const buildNode = (node: Node, key: string | null, index: number | null, id: string): JsonStructureNode | null => {
    if (nodeCount >= nodeLimit) {
      truncated = true;
      return null;
    }
    nodeCount += 1;

    const kind = node.type as JsonValueKind;
    const children: JsonStructureNode[] = [];
    const sourceChildren = kind === "object" || kind === "array" ? (node.children ?? []) : [];
    const seenKeys = new Map<string, number>();

    for (let childIndex = 0; childIndex < sourceChildren.length; childIndex += 1) {
      if (nodeCount >= nodeLimit) {
        truncated = true;
        break;
      }
      const sourceChild = sourceChildren[childIndex];
      if (kind === "object") {
        if (sourceChild.type !== "property") continue;
        const keyNode = sourceChild.children?.[0];
        const valueNode = sourceChild.children?.[1];
        if (keyNode?.type !== "string" || !valueNode) continue;
        const childKey = String(keyNode.value);
        const occurrence = seenKeys.get(childKey) ?? 0;
        seenKeys.set(childKey, occurrence + 1);
        const child = buildNode(valueNode, childKey, null, structureId(id, childKey, occurrence));
        if (child) children.push(child);
        else break;
      } else if (kind === "array") {
        const child = buildNode(sourceChild, null, childIndex, structureId(id, String(childIndex), 0));
        if (child) children.push(child);
        else break;
      }
    }

    return {
      id,
      key,
      index,
      kind,
      preview: valuePreview(node, sourceChildren.length, text),
      line: lineNumberAt(lineStarts, node.offset),
      offset: node.offset,
      childCount: sourceChildren.length,
      children,
      truncated: children.length < sourceChildren.length,
    };
  };

  return {
    root: buildNode(tree, null, null, "root"),
    nodeCount,
    truncated,
  };
}

export function collectJsonBranchKeys(root: JsonStructureNode | null) {
  if (!root) return [];
  const keys: string[] = [];
  const visit = (node: JsonStructureNode) => {
    if (!node.children.length) return;
    keys.push(node.id);
    node.children.forEach(visit);
  };
  visit(root);
  return keys;
}

export function defaultJsonExpandedKeys(root: JsonStructureNode | null, nodeCount: number) {
  if (!root) return [];
  const maxDepth = nodeCount > JSON_STRUCTURE_EXPAND_ALL_LIMIT ? JSON_STRUCTURE_LARGE_EXPAND_DEPTH : Infinity;
  const keys: string[] = [];
  const visit = (node: JsonStructureNode, depth: number) => {
    if (!node.children.length || depth >= maxDepth) return;
    keys.push(node.id);
    node.children.forEach((child) => visit(child, depth + 1));
  };
  visit(root, 0);
  return keys;
}
