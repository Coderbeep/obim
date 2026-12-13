# Delivery and verification · `delivery`

[Map](../README.md) · [File index](../inventory.md) · [startup](../flows.md#startup) · [Later work](../simplification.md#native-build)

Own build roots, package API verification, CI and release artifacts. [runtime](runtime.md) owns actual Electron composition. [editor](editor.md) owns source behavior. The catalog is for browser inspection. No production web workspace build was found.

## Start here

1. [`package.json`](../../../package.json) Compare `verify`, `dev`, `build`, `test:editor-package`, `design-graph` and `build:mac` with `.github/workflows/{ci,release}.yml`.
2. [`electron.vite.config.ts`](../../../electron.vite.config.ts) Main, preload and renderer are separate targets. `pdfAssetsPlugins` serves/emits cmaps, standard_fonts, iccs and wasm. Development CSP changes apply only on serve.
3. [`packages/editor/package.json`](../../../packages/editor/package.json) `exports` maps root, CSS and wildcard leaf paths to dist. `vite.config.ts` builds all non-declaration TS entries as ESM/CJS and a separate CSS pass.
4. [`vitest.config.mts`](../../../vitest.config.mts) Compare root projects and `tests/setup.ts` to `packages/editor/vitest.config.ts` and `consumer/vitest.config.mjs`.

`tsconfig*.json`, `eslint.config.mjs`, `pnpm-workspace.yaml`, lockfile, `components.json`, `postcss.config.js`, `.nvmrc`, `vite.design-graph.config.ts` and `electron-builder.yml` are root controls. `scripts/check-editor-package.mjs`, editor `scripts/finish-build.mjs`, `consumer/*`, `tests/*`, native build scripts, `build/*` and `.github/workflows/*` define verification and packaging. `scripts/benchmark-pdf-geometry.mjs` compares a baseline. `scripts/inventory-buttons.mjs` writes a generated catalog input.

## State and contracts

`@shared` resolves to `src/shared`, `@renderer` to `src/renderer/src` on web and tests. Node/tests TypeScript also map `@/*` to main. Do not assume every TypeScript path exists in Vite. Root TS is references-only. Obim consumes the built editor through pnpm workspace linkage. Renderer watch ignores dist. Rebuild and restart if stale. Preserve compatible React, CodeMirror and Lezer peers. Main also reaches editor leaf helpers via shared re-exports.

ESLint confines atom construction to renderer store and restricts React, feature imports and direct preload globals there. It does not enforce transitive purity. `calendarStore` and `dailyNoteDirectoryStore` import renderer config. `explorerSortStore` uses storage. Vendor is excluded. No comprehensive graph gate found. `store-lifecycle`, `trusted-ipc`, `electron-vite-config` and the packed consumer test concrete boundaries.

Builder includes out and package metadata. macOS adds two helpers and purpose strings. Darwin scripts use xcrun, Swift, lipo and Objective-C for Reminders. Linux CI verifies, builds and checks unpacked packaging. Tag release checks version and main ancestry, verifies, builds DMGs, NSIS, AppImage and deb, checks signatures and creates a draft with checksums. Release overrides signing/notarization. See [release gap](../simplification.md#native-build).

## Change guide

For a new editor leaf, add a TS entry and compatible types, then exercise a packed import from the consumer. Avoid an app source alias that would bypass exports. For a new PDF asset family change dev and packaged plugin allowlists together. For native changes also check bundle resources, architecture slices and actual release workflow.

## Verification

## Checks

Use Node 26.7.0 and pnpm 11.19.0 with a frozen-lockfile installation. From root run `pnpm run build:editor` before individual filters. `pnpm run test:editor-package` builds, typechecks and tests the package, then packs and extracts a temporary consumer using installed dependencies, checks Bundler/NodeNext, CJS tables, CSS/fonts and browser build. Requires npm and tar. `pnpm run verify` covers typecheck, non-fixing lint and tests. `pnpm run build` additionally produces app and native output. `pnpm run lint` modifies files.

Root `.test.ts(x)` uses Node and `.vitest.ts(x)` jsdom by project, subject to file overrides. Editor project patterns use `.ts`. Root setup supplies a storage fallback. Coverage thresholds apply to selected extension and explorer paths, not the entire app. Browser and native checks require separate environments. All commands here are recommendations.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run tests/electron-vite-config.vitest.ts tests/design-graph.test.ts tests/trusted-ipc.test.ts tests/store-lifecycle.test.ts
```
