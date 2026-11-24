/**
 * Regenerate the Button scheme inventory used by the design board.
 *
 *   node scripts/inventory-buttons.mjs
 *
 * Reads every `<Button>` and `<IconButton>` occurrence under src/renderer/src
 * and writes src/renderer/src/design-graph/buttonInventory.ts.
 *
 * This is a development aid only; it never runs as part of the app build.
 */
import console from "node:console";
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { URL } from "node:url";

const ROOT = new URL("..", import.meta.url).pathname;

/** Names mirrored from the primitive; typecheck proves they still exist. */
const BUTTON_VARIANTS = [
  "default",
  "destructive",
  "outline",
  "secondary",
  "ghost",
  "link",
];
const BUTTON_SIZES = ["default", "xs", "sm", "lg", "icon", "icon-xs", "icon-sm", "icon-lg"];

/**
 * Defaults come from the primitives themselves, never from an assumption here.
 * A hardcoded default silently mislabels every caller that omits the prop, which
 * is exactly how the board once reported 96 uses of a size nothing requested.
 */
function readPrimitiveDefaults() {
  const ui = `${ROOT}/src/renderer/src/shared/ui`;
  const buttonSrc = readFileSync(`${ui}/button.tsx`, "utf8");
  const iconSrc = readFileSync(`${ui}/IconButton.tsx`, "utf8");

  const block = (src) => src.match(/defaultVariants:\s*\{([\s\S]*?)\}/)?.[1] ?? "";
  const field = (src, name) => block(src).match(new RegExp(`\\b${name}:\\s*["']([a-z-]+)["']`))?.[1];

  const button = { variant: field(buttonSrc, "variant"), size: field(buttonSrc, "size") };
  // IconButton wraps Button and takes its size from a default parameter, not cva.
  const icon = {
    variant: iconSrc.match(/\bvariant\s*=\s*["']([a-z-]+)["']/)?.[1],
    size: iconSrc.match(/\bsize\s*=\s*["']([a-z-]+)["']/)?.[1],
  };

  for (const [name, defaults] of Object.entries({ Button: button, IconButton: icon })) {
    if (!defaults.variant || !defaults.size) {
      throw new Error(`Could not read ${name} defaults from the primitive; refusing to write a wrong board.`);
    }
  }
  return { button, icon };
}

const DEFAULTS = readPrimitiveDefaults();

const SOURCE_GLOB = "src/renderer/src --include=*.tsx";
const EXCLUDED = ["shared/ui/", "design-graph/"];

const files = execSync(`grep -rl 'shared/ui/button\\|shared/ui/IconButton' ${SOURCE_GLOB}`, {
  encoding: "utf8",
  cwd: ROOT,
})
  .trim()
  .split("\n")
  .filter((f) => f && !EXCLUDED.some((part) => f.includes(part)));

/** Read a JSX opening tag from its `<`, honouring quotes and brace nesting. */
function readTag(src, start) {
  let braces = 0;
  let quote = null;
  for (let i = start + 1; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") braces++;
    else if (c === "}") braces--;
    else if (c === ">" && braces === 0) return { attrs: src.slice(start + 1, i), end: i };
  }
  return null;
}

function attr(attrs, name) {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`));
  return m ? (m[1] ?? m[2]) : null;
}

/** Literal label text only: reject JSX, expressions, entities, and long prose. */
function literalLabel(children) {
  const text = children.trim();
  if (!text || /[{}<>]/.test(text) || !/^[A-Za-z]/.test(text) || text.length > 28) return null;
  return text;
}

const buttonUsage = new Map();
const iconUsage = new Map();
const dynamicSites = [];
let buttonTotal = 0;
let iconTotal = 0;
let implicitSizeUses = 0;

for (const file of files) {
  const src = readFileSync(`${ROOT}/${file}`, "utf8");
  const rel = file.replace("src/renderer/src/", "");

  for (const match of src.matchAll(/<(Button|IconButton)\b/g)) {
    const component = match[1];
    const tag = readTag(src, match.index);
    if (!tag) continue;
    const { attrs, end } = tag;

    // A variant chosen at runtime cannot be attributed to one pair.
    const dynamic = attrs.match(/(?:^|\s)variant=\{([\s\S]*?)\}(?=\s|$)/);
    if (dynamic) {
      const values = [...dynamic[1].matchAll(/["'`]([a-z-]+)["'`]/g)]
        .map((m) => m[1])
        .filter((v) => BUTTON_VARIANTS.includes(v));
      if (values.length) {
        const size = attr(attrs, "size") ?? DEFAULTS.button.size;
        const existing = dynamicSites.find((s) => s.file === rel && s.size === size);
        if (existing) values.forEach((v) => existing.variants.includes(v) || existing.variants.push(v));
        else dynamicSites.push({ file: rel, variants: [...new Set(values)], size });
        continue;
      }
    }

    const isIcon = component === "IconButton";
    const defaults = isIcon ? DEFAULTS.icon : DEFAULTS.button;
    const variant = attr(attrs, "variant") ?? defaults.variant;
    const size = attr(attrs, "size") ?? defaults.size;

    const bucket = isIcon ? iconUsage : buttonUsage;
    const key = `${variant}|${size}`;
    if (!bucket.has(key)) bucket.set(key, { uses: 0, files: new Set(), samples: new Set() });
    const record = bucket.get(key);
    record.uses++;
    record.files.add(rel);
    if (!isIcon) {
      const label = literalLabel(src.slice(end + 1, end + 120).split("</Button>")[0] ?? "");
      if (label) record.samples.add(label);
    }
    if (isIcon) iconTotal++;
    else buttonTotal++;
    if (!isIcon && !attr(attrs, "size")) implicitSizeUses++;
  }
}

const toRows = (bucket) =>
  [...bucket.entries()]
    .map(([key, value]) => {
      const [variant, size] = key.split("|");
      return { variant, size, uses: value.uses, files: value.files.size, samples: [...value.samples].slice(0, 3) };
    })
    .sort((a, b) => b.uses - a.uses || a.variant.localeCompare(b.variant) || a.size.localeCompare(b.size));

const rows = toRows(buttonUsage);
const iconRows = toRows(iconUsage);

const q = (value) => JSON.stringify(value);
const rowsTs = (list) =>
  list
    .map(
      (row) =>
        `  { variant: ${q(row.variant)}, size: ${q(row.size)}, uses: ${row.uses}, files: ${row.files},\n` +
        `    samples: [${row.samples.map(q).join(", ")}] },`,
    )
    .join("\n");

const dynamicTs = dynamicSites
  .map((site) => `  { file: ${q(site.file)}, size: ${q(site.size)}, variants: [${site.variants.map(q).join(", ")}] },`)
  .join("\n");

const output = `/**
 * Button scheme inventory — generated by \`node scripts/inventory-buttons.mjs\`.
 *
 * Do not hand-edit. Re-run the script after any button usage change so the
 * design board keeps reflecting production instead of drifting from it.
 */
import type { VariantProps } from "class-variance-authority";

import { buttonVariants } from "@renderer/shared/ui/button";

/** Taken from the primitive itself, so a rename fails typecheck instead of drifting. */
export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

export type ButtonUsage = {
  variant: ButtonVariant;
  size: ButtonSize;
  /** JSX occurrences found in production source. */
  uses: number;
  /** Distinct files containing at least one occurrence. */
  files: number;
  /** Literal labels sampled from production call sites. */
  samples: readonly string[];
};

export const BUTTON_VARIANTS: readonly ButtonVariant[] = [
${BUTTON_VARIANTS.map((v) => `  ${q(v)},`).join("\n")}
];

export const BUTTON_SIZES: readonly ButtonSize[] = [
${BUTTON_SIZES.map((s) => `  ${q(s)},`).join("\n")}
];

/** Every variant/size pair the application actually renders. */
export const BUTTON_USAGE: readonly ButtonUsage[] = [
${rowsTs(rows)}
];

/** \`IconButton\` occurrences. Defaults are \`variant="outline"\`, \`size="icon-sm"\`. */
export const ICON_BUTTON_USAGE: readonly ButtonUsage[] = [
${rowsTs(iconRows)}
];

/** Call sites whose variant depends on runtime state, so no single row shows them. */
export const DYNAMIC_BUTTON_SITES = [
${dynamicTs}
] as const;

export const BUTTON_TOTALS = {
  buttonInstances: ${buttonTotal},
  iconButtonInstances: ${iconTotal},
  files: ${files.length},
  usedCombinations: ${rows.length},
  exposedCombinations: BUTTON_VARIANTS.length * BUTTON_SIZES.length,
  /** \`<Button>\` uses that write no \`size\` and therefore render the primitive default. */
  implicitSizeUses: ${implicitSizeUses},
};

export const buttonStateId = (variant: string, size: string) => \`button-\${variant}-\${size}\`;

/** State ids for every used pair, shared by the board index and the specimens. */
export const BUTTON_STATE_IDS: readonly string[] = [
  ...BUTTON_USAGE.map((row) => buttonStateId(row.variant, row.size)),
  ...ICON_BUTTON_USAGE.map((row) => \`icon-\${buttonStateId(row.variant, row.size)}\`),
  "button-disabled-default",
  "button-disabled-outline",
  "button-disabled-ghost",
  "button-selected-icon",
];
`;

writeFileSync(`${ROOT}/src/renderer/src/design-graph/buttonInventory.ts`, output);

console.log(`Scanned ${files.length} files: ${buttonTotal} <Button>, ${iconTotal} <IconButton>`);
console.log(`Used pairs: ${rows.length + iconRows.length} of ${BUTTON_VARIANTS.length * BUTTON_SIZES.length}`);
console.log("\n<Button>");
for (const row of rows) {
  console.log(`${String(row.uses).padStart(4)}  ${`${row.variant} / ${row.size}`.padEnd(26)} ${row.files}f  ${row.samples.join(" · ")}`);
}
console.log("\n<IconButton>");
for (const row of iconRows) {
  console.log(`${String(row.uses).padStart(4)}  ${`${row.variant} / ${row.size}`.padEnd(26)} ${row.files}f`);
}
if (dynamicSites.length) {
  console.log("\nRuntime-selected variants:");
  for (const site of dynamicSites) console.log(`  ${site.file} → ${site.variants.join(" / ")} @ ${site.size}`);
}
