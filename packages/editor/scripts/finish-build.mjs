import { URL } from "node:url";
import { copyFile, mkdir } from "node:fs/promises";
await mkdir(new URL("../dist/vendor/", import.meta.url), { recursive: true });
for (const name of [
  "codemirror-markdown-tables.d.ts",
  "LICENSE.codemirror-markdown-tables",
  "codemirror-markdown-tables@1.0.1.patch",
]) {
  await copyFile(new URL(`../src/vendor/${name}`, import.meta.url), new URL(`../dist/vendor/${name}`, import.meta.url));
}
await copyFile(
  new URL("../node_modules/@pierre/icons/LICENSE", import.meta.url),
  new URL("../dist/vendor/LICENSE.pierre-icons", import.meta.url),
);
await copyFile(new URL("../src/styles.css.d.ts", import.meta.url), new URL("../dist/styles.css.d.ts", import.meta.url));
