// Ordinary table line breaks retain their existing <br> representation. A code
// span needs a separate marker: <br> is useful literal code, unlike HTML breaks.
// Escape the marker's prefix too, so even literal marker text is reversible.
const CodePrefix = '<br data-obim-code="';
const CodeNewline = `${CodePrefix}newline">`;
const CodeLiteral = `${CodePrefix}literal">`;

function escapedAt(source: string, position: number) {
  let slashes = 0;
  while (position > 0 && source[--position] === "\\") slashes += 1;
  return slashes % 2 === 1;
}

function codeSpans(source: string) {
  const spans: Array<{ from: number; to: number }> = [];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] !== "`" || escapedAt(source, index)) continue;
    let end = index + 1;
    while (source[end] === "`") end += 1;
    const marker = source.slice(index, end);
    let close = source.indexOf(marker, end);
    while (close !== -1 && (source[close - 1] === "`" || source[close + marker.length] === "`")) {
      close = source.indexOf(marker, close + marker.length);
    }
    if (close === -1) {
      index = end - 1;
      continue;
    }
    spans.push({ from: end, to: close });
    index = close + marker.length - 1;
  }
  return spans;
}

export function encodeTableCellSourceWithOffsets(source: string) {
  const spans = codeSpans(source);
  let spanIndex = 0;
  let encoded = "";
  const offsets = [0];
  const append = (text: string, consumed = 1) => {
    const from = encoded.length;
    encoded += text;
    for (let part = 1; part <= consumed; part += 1) offsets.push(part === consumed ? encoded.length : from + part);
  };
  for (let index = 0; index < source.length; index += 1) {
    while (spans[spanIndex] && index >= spans[spanIndex].to) spanIndex += 1;
    const code = spans[spanIndex] && index >= spans[spanIndex].from;
    if (code && source.startsWith(CodePrefix, index)) {
      append(CodeLiteral, CodePrefix.length);
      index += CodePrefix.length - 1;
    } else if (source[index] === "\n" || source[index] === "\r") {
      const consumed = source[index] === "\r" && source[index + 1] === "\n" ? 2 : 1;
      append(code ? CodeNewline : "<br>", consumed);
      index += consumed - 1;
    } else {
      append(source[index]);
    }
  }
  const insertions = [...encoded.matchAll(/(?<!\\)(\\\\)*\|/g)].map((match) => match.index + match[0].length - 1);
  let inserted = 0;
  return {
    source: encoded.replace(/(?<!\\)(\\\\)*\|/g, "\\$&"),
    offsets: offsets.map((offset) => {
      while (insertions[inserted] !== undefined && insertions[inserted] < offset) inserted += 1;
      return offset + inserted;
    }),
  };
}

export const encodeTableCellSource = (source: string) => encodeTableCellSourceWithOffsets(source).source;

export function decodeTableCellSourceWithOffsets(serialized: string) {
  const spans = codeSpans(serialized);
  let spanIndex = 0;
  let source = "";
  const offsets = [0];
  const append = (text: string, from: number, to: number) => {
    source += text;
    for (let index = 1; index <= text.length; index += 1) {
      offsets.push(index === text.length ? to : Math.min(from + index, to));
    }
  };
  for (let index = 0; index < serialized.length;) {
    while (spans[spanIndex] && index >= spans[spanIndex].to) spanIndex += 1;
    const code = spans[spanIndex] && index >= spans[spanIndex].from;
    if (code && serialized.startsWith(CodeLiteral, index)) {
      append(CodePrefix, index, index + CodeLiteral.length);
      index += CodeLiteral.length;
    } else if (code && serialized.startsWith(CodeNewline, index)) {
      append("\n", index, index + CodeNewline.length);
      index += CodeNewline.length;
    } else if (!code && serialized.startsWith("<br>", index)) {
      append("\n", index, index + 4);
      index += 4;
    } else if (serialized.startsWith("\\|", index)) {
      append("|", index, index + 2);
      index += 2;
    } else {
      append(serialized[index], index, index + 1);
      index += 1;
    }
  }
  return { source, offsets };
}

export const decodeTableCellSource = (source: string) => decodeTableCellSourceWithOffsets(source).source;

export const tableCellCodec = {
  encode: encodeTableCellSource,
  decode: decodeTableCellSource,
  encodeOffsets: (source: string) => encodeTableCellSourceWithOffsets(source).offsets,
  decodeOffsets: (source: string) => decodeTableCellSourceWithOffsets(source).offsets,
};
